-- The e2e database's data (apps/frontend/e2e/AGENTS.md, Fixtures). scripts/e2e-prepare.mjs loads it into a fresh,
-- migrated iracing_engineer_e2e before every run; by hand:
--   PGOPTIONS='-c e2e.main_sub=<sub>' psql -v ON_ERROR_STOP=1 -d iracing_engineer_e2e -f database.sql
--
-- e2e.main_sub is the test account's OIDC subject (E2E_USER_SUB): its first sign-in finds the user row below, so the
-- schedules are its own. Every time is relative to now(), which is fixed for the transaction. Rows are written as the
-- app writes them, change history included, so Undo, Restore and the history read true.
--
-- What is seeded:
--   Users       Jordan Hayes (the test account, iRacing 900001), Alex Moreau (900002), Priya Natarajan (900003),
--               Tom Becker (900004), Marco Rossi (900005), Sofia Lindqvist (900006), Kenji Watanabe (900007),
--               Lena Fischer (900008). The teammates never sign in.
--   Schedules   Nürburgring 24 Hours  draft, Jordan's, settings only
--               Watkins Glen 6 Hours  signup open, Alex's; Jordan is a member; availability, preferences, 3 of 6 slots
--               Petit Le Mans         final, Jordan's, every slot filled
--               Spa 8 Hours           signup open, Jordan's, all four members; availability, preferences, 5 of 8
--                                     drivers and 3 spotters (the Planner screenshots)
--               Daytona 24 Hours      signup open, Jordan's, all eight members; availability, 6 of 12 drivers and 4
--                                     spotters (the large-team Planner screenshots)
--               Sebring 12 Hours      live, Jordan's: a 12 h race 3 h 27 m in, linked to session 90000001:0, car 12.
--                                     Stints 1-3 done (Jordan, Alex, Priya; Alex's and Priya's stops confirmed repairs
--                                     after contact incidents, which put the race off plan), Tom in the car since
--                                     slot 4.
--               Bathurst 12 Hour      live, Jordan's: a 12 h race 4 h 15 m in, linked to session 90000002:0, car 7.
--                                     Stints 1-4 done with routine stops, on plan; Jordan in the car since slot 5.
--                                     Each Live race's in-memory session comes from the Redis checkpoint the prepare
--                                     script writes. With two, Race Control asks which to show.
--                                     Both races' laps have each driver's pace and fuel a lap, and out laps, in laps
--                                     and Sebring's two contact laps that count for neither (the lap history).

BEGIN;

-- Helpers, gone when the connection closes.

CREATE FUNCTION pg_temp.uid(handle text) RETURNS int LANGUAGE sql STABLE AS $$
  SELECT id FROM users
  WHERE sub = CASE handle WHEN 'main' THEN current_setting('e2e.main_sub') ELSE 'e2e-' || handle END
$$;

CREATE FUNCTION pg_temp.sid(token text) RETURNS int LANGUAGE sql STABLE AS $$
  SELECT id FROM schedules WHERE invite_token = token
$$;

-- An availability key: a UTC hour exactly as the app writes it (toISOString), since lookups compare strings.
CREATE FUNCTION pg_temp.hour_key(ts timestamptz) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(date_trunc('hour', ts AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24":00:00.000Z"')
$$;

CREATE FUNCTION pg_temp.iso(ts timestamptz) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT to_jsonb(to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
$$;

-- One change group with one entry: what a single write logs.
CREATE FUNCTION pg_temp.log_change(
  p_schedule int, p_user int, p_at timestamptz, p_scope text, p_kind text, p_target text, p_before jsonb,
  p_after jsonb
) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE g bigint;
BEGIN
  INSERT INTO schedule_change_groups (schedule_id, user_id, at, scope)
  VALUES (p_schedule, p_user, p_at, p_scope) RETURNING id INTO g;
  INSERT INTO schedule_changes (schedule_id, user_id, at, scope, kind, target, before, after, group_id)
  VALUES (p_schedule, p_user, p_at, p_scope, p_kind, p_target, p_before, p_after, g);
  RETURN g;
END $$;

-- A new schedule and the owner's first settings, as two writes: create, then the setup drawer's save.
CREATE FUNCTION pg_temp.log_created(p_schedule int, p_at timestamptz) RETURNS void LANGUAGE plpgsql AS $$
DECLARE s schedules; g bigint;
BEGIN
  SELECT * INTO s FROM schedules WHERE id = p_schedule;
  PERFORM pg_temp.log_change(s.id, s.owner_id, p_at, 'setup', 'created', NULL, NULL, NULL);
  INSERT INTO schedule_change_groups (schedule_id, user_id, at, scope)
  VALUES (s.id, s.owner_id, p_at + interval '5 minutes', 'setup') RETURNING id INTO g;
  INSERT INTO schedule_changes (schedule_id, user_id, at, scope, kind, target, before, after, group_id)
  SELECT s.id, s.owner_id, p_at + interval '5 minutes', 'setup', 'setting', f.target, f.before, f.after, g
  FROM (VALUES
    ('name', '"Untitled schedule"'::jsonb, to_jsonb(s.name)),
    ('event', 'null', to_jsonb(s.event)),
    ('startsAt', 'null', pg_temp.iso(s.starts_at)),
    ('durationMin', 'null', to_jsonb(s.duration_min)),
    ('stintMin', 'null', to_jsonb(s.stint_min)),
    ('lapTimeMs', 'null', to_jsonb(s.lap_time_ms))
  ) AS f(target, before, after)
  WHERE f.after IS NOT NULL AND f.after <> 'null'::jsonb;
END $$;

-- A member joining by invite: the row, with the next colour, and its log entry.
CREATE FUNCTION pg_temp.add_member(p_schedule int, p_user int, p_colour text, p_at timestamptz)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO schedule_members (schedule_id, user_id, colour, joined_at) VALUES (p_schedule, p_user, p_colour, p_at);
  PERFORM pg_temp.log_change(p_schedule, p_user, p_at, 'setup', 'member_joined', 'user:' || p_user, NULL,
    jsonb_build_object('colour', p_colour));
END $$;

CREATE FUNCTION pg_temp.set_status(p_schedule int, p_from text, p_to text, p_at timestamptz)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE schedules SET status = p_to WHERE id = p_schedule;
  PERFORM pg_temp.log_change(p_schedule, (SELECT owner_id FROM schedules WHERE id = p_schedule), p_at, 'setup', 'status',
    NULL, to_jsonb(p_from), to_jsonb(p_to));
END $$;

-- Every slot filled by an even rotation (Generate, "even"): driver n is rotation[n], the spotter the next driver.
CREATE FUNCTION pg_temp.fill_even(p_schedule int, p_rotation int[], p_at timestamptz)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE s schedules; g bigint; slots int;
BEGIN
  SELECT * INTO s FROM schedules WHERE id = p_schedule;
  slots := ceil(s.duration_min::numeric / s.stint_min);
  INSERT INTO schedule_positions (schedule_id, slot_no, role, user_id, updated_at)
  SELECT s.id, n, r.role,
    CASE r.role WHEN 'driver' THEN p_rotation[(n - 1) % cardinality(p_rotation) + 1]
                ELSE p_rotation[n % cardinality(p_rotation) + 1] END,
    p_at
  FROM generate_series(1, slots) AS n, (VALUES ('driver'), ('spotter')) AS r(role);
  INSERT INTO schedule_change_groups (schedule_id, user_id, at, scope, action, candidate)
  VALUES (s.id, s.owner_id, p_at, 'plan', 'generate', 'even') RETURNING id INTO g;
  INSERT INTO schedule_changes (schedule_id, user_id, at, scope, kind, target, before, after, group_id)
  SELECT s.id, s.owner_id, p_at, 'plan', 'position', format('slot:%s:%s', slot_no, role), 'null', to_jsonb(user_id), g
  FROM schedule_positions WHERE schedule_id = s.id ORDER BY slot_no, role;
END $$;

-- One position set by hand: its own write.
CREATE FUNCTION pg_temp.set_position(p_schedule int, p_slot int, p_role text, p_holder int, p_by int, p_at timestamptz)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO schedule_positions (schedule_id, slot_no, role, user_id, updated_at)
  VALUES (p_schedule, p_slot, p_role, p_holder, p_at);
  PERFORM pg_temp.log_change(p_schedule, p_by, p_at, 'plan', 'position', format('slot:%s:%s', p_slot, p_role), 'null',
    to_jsonb(p_holder));
END $$;

-- Users ---------------------------------------------------------------------------------------------------------------

INSERT INTO users (sub, public_id, "displayName", iracing_id, iracing_name, created_at)
SELECT v.sub, substr(encode(sha256(convert_to(v.sub, 'UTF8')), 'hex'), 1, 16), v.name, v.iracing_id, v.name,
  now() - interval '60 days'
FROM (VALUES
  (current_setting('e2e.main_sub'), 'Jordan Hayes', '900001'),
  ('e2e-alex', 'Alex Moreau', '900002'),
  ('e2e-priya', 'Priya Natarajan', '900003'),
  ('e2e-tom', 'Tom Becker', '900004'),
  ('e2e-marco', 'Marco Rossi', '900005'),
  ('e2e-sofia', 'Sofia Lindqvist', '900006'),
  ('e2e-kenji', 'Kenji Watanabe', '900007'),
  ('e2e-lena', 'Lena Fischer', '900008')
) AS v(sub, name, iracing_id);

-- Nürburgring 24 Hours: draft --------------------------------------------------------------------------------------

INSERT INTO schedules (owner_id, name, event, starts_at, duration_min, stint_min, lap_time_ms, invite_token, created_at)
VALUES (pg_temp.uid('main'), 'Nürburgring 24 Hours', 'Nordschleife 24h special event',
  date_trunc('day', now()) + interval '42 days 13 hours', 1440, 120, 500000, 'e2eDraftInviteToken000',
  now() - interval '3 days');
INSERT INTO schedule_members (schedule_id, user_id, colour, joined_at)
VALUES (pg_temp.sid('e2eDraftInviteToken000'), pg_temp.uid('main'), '#60a5fa', now() - interval '3 days');
SELECT pg_temp.log_created(pg_temp.sid('e2eDraftInviteToken000'), now() - interval '3 days');

-- Watkins Glen 6 Hours: signup open, Alex's ---------------------------------------------------------------------

INSERT INTO schedules (owner_id, name, event, starts_at, duration_min, stint_min, lap_time_ms, invite_token, created_at)
VALUES (pg_temp.uid('alex'), 'Watkins Glen 6 Hours', 'IMSA endurance series, round 3',
  date_trunc('day', now()) + interval '14 days 14 hours', 360, 60, 105000, 'e2eSignupInviteToken00',
  now() - interval '10 days');
INSERT INTO schedule_members (schedule_id, user_id, colour, joined_at)
VALUES (pg_temp.sid('e2eSignupInviteToken00'), pg_temp.uid('alex'), '#60a5fa', now() - interval '10 days');
SELECT pg_temp.log_created(pg_temp.sid('e2eSignupInviteToken00'), now() - interval '10 days');
SELECT pg_temp.set_status(pg_temp.sid('e2eSignupInviteToken00'), 'draft', 'signup_open', now() - interval '10 days' + interval '10 minutes');
SELECT pg_temp.add_member(pg_temp.sid('e2eSignupInviteToken00'), pg_temp.uid('main'), '#fb923c', now() - interval '9 days');
SELECT pg_temp.add_member(pg_temp.sid('e2eSignupInviteToken00'), pg_temp.uid('priya'), '#86efac', now() - interval '8 days');
SELECT pg_temp.add_member(pg_temp.sid('e2eSignupInviteToken00'), pg_temp.uid('tom'), '#e879f9', now() - interval '8 days' + interval '2 hours');

-- Jordan: soft in the race's fifth hour, prefers evenings in New York and two stints.
UPDATE schedule_members m
SET availability = jsonb_build_object(pg_temp.hour_key(s.starts_at + interval '4 hours'), 'soft'),
    availability_set_at = now() - interval '9 days' + interval '1 hour',
    preferred_hours = '{18,19,20}', time_zone = 'America/New_York', target_stints = 2,
    preferences_set_at = now() - interval '9 days' + interval '1 hour'
FROM schedules s
WHERE s.id = m.schedule_id AND s.invite_token = 'e2eSignupInviteToken00' AND m.user_id = pg_temp.uid('main');
SELECT pg_temp.log_change(m.schedule_id, m.user_id, m.availability_set_at, 'member', 'availability', 'user:' || m.user_id,
  '{}', m.availability)
FROM schedule_members m WHERE m.schedule_id = pg_temp.sid('e2eSignupInviteToken00') AND m.user_id = pg_temp.uid('main');
SELECT pg_temp.log_change(m.schedule_id, m.user_id, m.preferences_set_at + interval '1 minute', 'member', 'preferences',
  'user:' || m.user_id, '{"preferredHours": [], "timeZone": null, "targetStints": null}',
  jsonb_build_object('preferredHours', to_jsonb(m.preferred_hours), 'timeZone', m.time_zone, 'targetStints',
    m.target_stints))
FROM schedule_members m WHERE m.schedule_id = pg_temp.sid('e2eSignupInviteToken00') AND m.user_id = pg_temp.uid('main');

-- Priya: cannot do the first two hours.
UPDATE schedule_members m
SET availability = jsonb_build_object(pg_temp.hour_key(s.starts_at), 'hard',
      pg_temp.hour_key(s.starts_at + interval '1 hour'), 'hard'),
    availability_set_at = now() - interval '7 days'
FROM schedules s
WHERE s.id = m.schedule_id AND s.invite_token = 'e2eSignupInviteToken00' AND m.user_id = pg_temp.uid('priya');
SELECT pg_temp.log_change(m.schedule_id, m.user_id, m.availability_set_at, 'member', 'availability', 'user:' || m.user_id,
  '{}', m.availability)
FROM schedule_members m WHERE m.schedule_id = pg_temp.sid('e2eSignupInviteToken00') AND m.user_id = pg_temp.uid('priya');

-- Three of six slots signed up for; 4 to 6 are open.
SELECT pg_temp.set_position(pg_temp.sid('e2eSignupInviteToken00'), 1, 'driver', pg_temp.uid('alex'), pg_temp.uid('alex'), now() - interval '6 days');
SELECT pg_temp.set_position(pg_temp.sid('e2eSignupInviteToken00'), 1, 'spotter', pg_temp.uid('tom'), pg_temp.uid('tom'), now() - interval '6 days' + interval '1 hour');
SELECT pg_temp.set_position(pg_temp.sid('e2eSignupInviteToken00'), 2, 'driver', pg_temp.uid('main'), pg_temp.uid('main'), now() - interval '5 days');
SELECT pg_temp.set_position(pg_temp.sid('e2eSignupInviteToken00'), 2, 'spotter', pg_temp.uid('alex'), pg_temp.uid('alex'), now() - interval '5 days' + interval '1 hour');
SELECT pg_temp.set_position(pg_temp.sid('e2eSignupInviteToken00'), 3, 'driver', pg_temp.uid('tom'), pg_temp.uid('tom'), now() - interval '4 days');
SELECT pg_temp.set_position(pg_temp.sid('e2eSignupInviteToken00'), 3, 'spotter', pg_temp.uid('main'), pg_temp.uid('main'), now() - interval '4 days' + interval '1 hour');

-- Petit Le Mans: final, every slot filled ------------------------------------------------------------------------

INSERT INTO schedules (owner_id, name, event, starts_at, duration_min, stint_min, lap_time_ms, invite_token, created_at)
VALUES (pg_temp.uid('main'), 'Petit Le Mans', 'Road Atlanta 10 hours',
  date_trunc('day', now()) + interval '7 days 16 hours', 600, 60, 72000, 'e2eFinalInviteToken000',
  now() - interval '20 days');
INSERT INTO schedule_members (schedule_id, user_id, colour, joined_at)
VALUES (pg_temp.sid('e2eFinalInviteToken000'), pg_temp.uid('main'), '#60a5fa', now() - interval '20 days');
SELECT pg_temp.log_created(pg_temp.sid('e2eFinalInviteToken000'), now() - interval '20 days');
SELECT pg_temp.set_status(pg_temp.sid('e2eFinalInviteToken000'), 'draft', 'signup_open', now() - interval '20 days' + interval '10 minutes');
SELECT pg_temp.add_member(pg_temp.sid('e2eFinalInviteToken000'), pg_temp.uid('alex'), '#fb923c', now() - interval '19 days');
SELECT pg_temp.add_member(pg_temp.sid('e2eFinalInviteToken000'), pg_temp.uid('priya'), '#86efac', now() - interval '18 days');
SELECT pg_temp.add_member(pg_temp.sid('e2eFinalInviteToken000'), pg_temp.uid('tom'), '#e879f9', now() - interval '18 days' + interval '3 hours');
SELECT pg_temp.fill_even(pg_temp.sid('e2eFinalInviteToken000'),
  ARRAY[pg_temp.uid('main'), pg_temp.uid('alex'), pg_temp.uid('priya'), pg_temp.uid('tom')], now() - interval '12 days');
SELECT pg_temp.set_status(pg_temp.sid('e2eFinalInviteToken000'), 'signup_open', 'final', now() - interval '11 days');

-- Spa 8 Hours: signup open, Jordan's, half signed up (Fixtures/schedules.ts, planner) -------------------------------

INSERT INTO schedules (owner_id, name, event, starts_at, duration_min, stint_min, lap_time_ms, invite_token, created_at)
VALUES (pg_temp.uid('main'), 'Spa 8 Hours', 'Circuit de Spa-Francorchamps, GT3',
  date_trunc('day', now()) + interval '10 days 13 hours', 480, 60, 138000, 'e2ePlannerInviteToken0',
  now() - interval '5 days');
INSERT INTO schedule_members (schedule_id, user_id, colour, joined_at)
VALUES (pg_temp.sid('e2ePlannerInviteToken0'), pg_temp.uid('main'), '#60a5fa', now() - interval '5 days');
SELECT pg_temp.log_created(pg_temp.sid('e2ePlannerInviteToken0'), now() - interval '5 days');
SELECT pg_temp.set_status(pg_temp.sid('e2ePlannerInviteToken0'), 'draft', 'signup_open', now() - interval '5 days' + interval '10 minutes');
SELECT pg_temp.add_member(pg_temp.sid('e2ePlannerInviteToken0'), pg_temp.uid('alex'), '#fb923c', now() - interval '4 days 20 hours');
SELECT pg_temp.add_member(pg_temp.sid('e2ePlannerInviteToken0'), pg_temp.uid('priya'), '#86efac', now() - interval '4 days 6 hours');
SELECT pg_temp.add_member(pg_temp.sid('e2ePlannerInviteToken0'), pg_temp.uid('tom'), '#e879f9', now() - interval '4 days');

-- Alex: cannot do the first hour. Priya: cannot do hours 5 and 6. Tom: rather not hours 7 and 8.
UPDATE schedule_members m
SET availability = CASE m.user_id
      WHEN pg_temp.uid('alex') THEN jsonb_build_object(pg_temp.hour_key(s.starts_at), 'hard')
      WHEN pg_temp.uid('priya') THEN jsonb_build_object(pg_temp.hour_key(s.starts_at + interval '4 hours'), 'hard',
        pg_temp.hour_key(s.starts_at + interval '5 hours'), 'hard')
      ELSE jsonb_build_object(pg_temp.hour_key(s.starts_at + interval '6 hours'), 'soft',
        pg_temp.hour_key(s.starts_at + interval '7 hours'), 'soft')
    END,
    availability_set_at = m.joined_at + interval '30 minutes'
FROM schedules s
WHERE s.id = m.schedule_id AND s.invite_token = 'e2ePlannerInviteToken0'
  AND m.user_id IN (pg_temp.uid('alex'), pg_temp.uid('priya'), pg_temp.uid('tom'));
SELECT pg_temp.log_change(m.schedule_id, m.user_id, m.availability_set_at, 'member', 'availability', 'user:' || m.user_id,
  '{}', m.availability)
FROM schedule_members m
WHERE m.schedule_id = pg_temp.sid('e2ePlannerInviteToken0') AND m.availability_set_at IS NOT NULL
ORDER BY m.availability_set_at;

-- Jordan: prefers evenings in New York and two stints.
UPDATE schedule_members m
SET preferred_hours = '{18,19,20}', time_zone = 'America/New_York', target_stints = 2,
    preferences_set_at = now() - interval '4 days 18 hours'
WHERE m.schedule_id = pg_temp.sid('e2ePlannerInviteToken0') AND m.user_id = pg_temp.uid('main');
SELECT pg_temp.log_change(m.schedule_id, m.user_id, m.preferences_set_at, 'member', 'preferences',
  'user:' || m.user_id, '{"preferredHours": [], "timeZone": null, "targetStints": null}',
  jsonb_build_object('preferredHours', to_jsonb(m.preferred_hours), 'timeZone', m.time_zone, 'targetStints',
    m.target_stints))
FROM schedule_members m WHERE m.schedule_id = pg_temp.sid('e2ePlannerInviteToken0') AND m.user_id = pg_temp.uid('main');

-- Five of eight drivers and three spotters signed up, each by the member taking it; slots 6 to 8 have no driver.
SELECT pg_temp.set_position(pg_temp.sid('e2ePlannerInviteToken0'), v.slot_no, v.role, pg_temp.uid(v.handle),
  pg_temp.uid(v.handle), now() - v.ago)
FROM (VALUES
  (1, 'driver', 'main', interval '4 days 17 hours'),
  (2, 'driver', 'alex', interval '4 days 2 hours'),
  (1, 'spotter', 'tom', interval '3 days 22 hours'),
  (3, 'driver', 'priya', interval '3 days 9 hours'),
  (2, 'spotter', 'priya', interval '3 days 8 hours'),
  (4, 'driver', 'tom', interval '2 days 20 hours'),
  (5, 'driver', 'main', interval '2 days 4 hours'),
  (3, 'spotter', 'main', interval '1 day 3 hours')
) AS v(slot_no, role, handle, ago)
ORDER BY v.ago DESC;

-- Daytona 24 Hours: signup open, Jordan's, eight members (Fixtures/schedules.ts, largeTeam) -------------------------

INSERT INTO schedules (owner_id, name, event, starts_at, duration_min, stint_min, lap_time_ms, invite_token, created_at)
VALUES (pg_temp.uid('main'), 'Daytona 24 Hours', 'Daytona International Speedway, GT3',
  date_trunc('day', now()) + interval '21 days 18 hours', 1440, 120, 107000, 'e2eLargeTeamInviteTok0',
  now() - interval '8 days');
INSERT INTO schedule_members (schedule_id, user_id, colour, joined_at)
VALUES (pg_temp.sid('e2eLargeTeamInviteTok0'), pg_temp.uid('main'), '#60a5fa', now() - interval '8 days');
SELECT pg_temp.log_created(pg_temp.sid('e2eLargeTeamInviteTok0'), now() - interval '8 days');
SELECT pg_temp.set_status(pg_temp.sid('e2eLargeTeamInviteTok0'), 'draft', 'signup_open', now() - interval '8 days' + interval '10 minutes');
-- In joining order, each with the next colour in the app's palette (apps/server/src/utils/schedule-colours.utils.ts).
SELECT pg_temp.add_member(pg_temp.sid('e2eLargeTeamInviteTok0'), pg_temp.uid(v.handle), v.colour, now() - v.ago)
FROM (VALUES
  ('alex', '#fb923c', interval '7 days 20 hours'),
  ('priya', '#86efac', interval '7 days 9 hours'),
  ('tom', '#e879f9', interval '7 days 2 hours'),
  ('marco', '#fde047', interval '6 days 15 hours'),
  ('sofia', '#22d3ee', interval '6 days 4 hours'),
  ('kenji', '#f87171', interval '5 days 22 hours'),
  ('lena', '#a78bfa', interval '5 days 11 hours')
) AS v(handle, colour, ago)
ORDER BY v.ago DESC;

-- Kenji: cannot do the first three hours. Sofia: cannot do hours 9 to 12, overnight in Stockholm. Marco: cannot do
-- hours 13 and 14. Lena: rather not hours 19 to 21. Tom: rather not the last hour.
UPDATE schedule_members m
SET availability = (
      SELECT jsonb_object_agg(pg_temp.hour_key(s.starts_at + make_interval(hours => a.h)), a.level)
      FROM (VALUES
        ('kenji', 0, 'hard'), ('kenji', 1, 'hard'), ('kenji', 2, 'hard'),
        ('sofia', 8, 'hard'), ('sofia', 9, 'hard'), ('sofia', 10, 'hard'), ('sofia', 11, 'hard'),
        ('marco', 12, 'hard'), ('marco', 13, 'hard'),
        ('lena', 18, 'soft'), ('lena', 19, 'soft'), ('lena', 20, 'soft'),
        ('tom', 23, 'soft')
      ) AS a(handle, h, level)
      WHERE pg_temp.uid(a.handle) = m.user_id),
    availability_set_at = m.joined_at + interval '45 minutes'
FROM schedules s
WHERE s.id = m.schedule_id AND s.invite_token = 'e2eLargeTeamInviteTok0'
  AND m.user_id IN (pg_temp.uid('kenji'), pg_temp.uid('sofia'), pg_temp.uid('marco'), pg_temp.uid('lena'),
    pg_temp.uid('tom'));
SELECT pg_temp.log_change(m.schedule_id, m.user_id, m.availability_set_at, 'member', 'availability', 'user:' || m.user_id,
  '{}', m.availability)
FROM schedule_members m
WHERE m.schedule_id = pg_temp.sid('e2eLargeTeamInviteTok0') AND m.availability_set_at IS NOT NULL
ORDER BY m.availability_set_at;

-- Six of twelve drivers and four spotters signed up, each by the member taking it; none against a "can't".
SELECT pg_temp.set_position(pg_temp.sid('e2eLargeTeamInviteTok0'), v.slot_no, v.role, pg_temp.uid(v.handle),
  pg_temp.uid(v.handle), now() - v.ago)
FROM (VALUES
  (1, 'driver', 'marco', interval '5 days 8 hours'),
  (1, 'spotter', 'sofia', interval '5 days 2 hours'),
  (2, 'driver', 'main', interval '4 days 19 hours'),
  (3, 'driver', 'alex', interval '4 days 6 hours'),
  (2, 'spotter', 'marco', interval '3 days 23 hours'),
  (3, 'spotter', 'kenji', interval '3 days 14 hours'),
  (4, 'driver', 'lena', interval '3 days 1 hour'),
  (5, 'driver', 'priya', interval '2 days 12 hours'),
  (4, 'spotter', 'priya', interval '2 days 11 hours'),
  (6, 'driver', 'tom', interval '1 day 7 hours')
) AS v(slot_no, role, handle, ago)
ORDER BY v.ago DESC;

-- The Live races ---------------------------------------------------------------------------------------------------

-- Sebring 12 Hours (SCHEDULES.live): green flag 3 h 27 m ago, two repairs behind it and off plan. Bathurst 12 Hour
-- (SCHEDULES.liveOnPlan): green flag 4 h 15 m ago, routine stops only and on plan, a quarter of the way into slot 5.
-- One row per race; every statement below runs for each.
CREATE TEMP TABLE e2e_race ON COMMIT DROP AS
SELECT v.token, v.name, v.event, v.track, date_trunc('second', now()) - make_interval(secs => v.in_s) AS t0,
  v.sub_session || ':0' AS session_key, v.sub_session, v.car_idx, v.car_number, v.lap_s, v.locked_through, v.created_ago
FROM (VALUES
  ('e2eLiveInviteToken0000', 'Sebring 12 Hours', 'Sebring International Raceway, GT3', 'Sebring International Raceway',
    12420, 90000001, 12, '12', 125.0, 4, interval '30 days'),
  ('e2eLive2InviteToken000', 'Bathurst 12 Hour', 'Mount Panorama Circuit, GT3', 'Mount Panorama Circuit',
    15300, 90000002, 7, '7', 123.0, 5, interval '25 days')
) AS v(token, name, event, track, in_s, sub_session, car_idx, car_number, lap_s, locked_through, created_ago);

INSERT INTO schedules (owner_id, name, event, starts_at, duration_min, stint_min, lap_time_ms, invite_token, created_at)
SELECT pg_temp.uid('main'), name, event, t0, 720, 60, (lap_s * 1000)::int, token, now() - created_ago
FROM e2e_race;
INSERT INTO schedule_members (schedule_id, user_id, colour, joined_at)
SELECT pg_temp.sid(token), pg_temp.uid('main'), '#60a5fa', now() - created_ago FROM e2e_race;
SELECT pg_temp.log_created(pg_temp.sid(token), now() - created_ago) FROM e2e_race;
SELECT pg_temp.set_status(pg_temp.sid(token), 'draft', 'signup_open', now() - created_ago + interval '10 minutes')
FROM e2e_race;
SELECT pg_temp.add_member(pg_temp.sid(r.token), pg_temp.uid(m.handle), m.colour, now() - r.created_ago + m.after)
FROM e2e_race r,
  (VALUES ('alex', '#fb923c', interval '1 day'), ('priya', '#86efac', interval '2 days'),
    ('tom', '#e879f9', interval '2 days 3 hours')) AS m(handle, colour, after)
ORDER BY r.token, m.after;
SELECT pg_temp.fill_even(pg_temp.sid(token),
  ARRAY[pg_temp.uid('main'), pg_temp.uid('alex'), pg_temp.uid('priya'), pg_temp.uid('tom')],
  now() - created_ago + interval '10 days')
FROM e2e_race;
SELECT pg_temp.set_status(pg_temp.sid(token), 'signup_open', 'final', now() - created_ago + interval '16 days')
FROM e2e_race;
SELECT pg_temp.set_status(pg_temp.sid(token), 'final', 'live', t0 - interval '20 minutes') FROM e2e_race;

-- Linked to the team's car in the race session; the slots up to the one under way have started.
UPDATE schedules s
SET link_state = 'linked', session_base = r.sub_session::text, car_idx = r.car_idx,
    linked_at = r.t0 - interval '30 minutes', locked_through = r.locked_through
FROM e2e_race r
WHERE s.invite_token = r.token;

INSERT INTO sessions (session_key, sub_session_id, session_id, session_num, track_name, car_name, session_type,
  started_at, planned_end_at)
SELECT session_key, sub_session, 1, 0, track, 'Porsche 911 GT3 R (992)', 'Race', t0, t0 + interval '12 hours'
FROM e2e_race;

INSERT INTO session_cars (session_key, car_idx, car_class_id, car_class_name, car_number, team_name)
SELECT session_key, car_idx, 4083, 'GT3', car_number, 'E2E Racing' FROM e2e_race;

-- What the session binder writes for a linked schedule: every member sees the session.
INSERT INTO user_sessions (user_id, session_key, source, car_idx, created_at)
SELECT m.user_id, r.session_key, 'schedule', r.car_idx, r.t0
FROM schedule_members m JOIN e2e_race r ON m.schedule_id = pg_temp.sid(r.token);

-- The stints: laps of lap_s, an in-lap's 10 s to the pit box, then the stop.
--   Sebring: Alex's and Priya's stops are confirmed repairs (480 s and 660 s, 440 s and 620 s of repairs left at
--   entry, over the 180 s threshold) after their contact incidents. Stints 1 to 3 take 11 590 s against the plan's
--   10 800, so the forecast runs about 15 min behind: past the 10 min threshold, off plan. Tom's stint is running: 6 laps.
--   Bathurst: 29-lap stints with routine stops of 40 to 48 s. Stints 1 to 4 take 14 483 s against the plan's 14 400, so
--   the forecast is on plan. Jordan's second stint is running: 6 laps.
CREATE TEMP TABLE e2e_stints ON COMMIT DROP AS
WITH plan AS (
  SELECT * FROM (VALUES
    ('e2eLiveInviteToken0000', 1, '900001', 'Jordan Hayes', 28, 45.0, NULL::real),
    ('e2eLiveInviteToken0000', 2, '900002', 'Alex Moreau', 28, 480.0, 440),
    ('e2eLiveInviteToken0000', 3, '900003', 'Priya Natarajan', 27, 660.0, 620),
    ('e2eLiveInviteToken0000', 4, '900004', 'Tom Becker', 6, NULL, NULL),
    ('e2eLive2InviteToken000', 1, '900001', 'Jordan Hayes', 29, 40.0, NULL),
    ('e2eLive2InviteToken000', 2, '900002', 'Alex Moreau', 29, 45.0, NULL),
    ('e2eLive2InviteToken000', 3, '900003', 'Priya Natarajan', 29, 42.0, NULL),
    ('e2eLive2InviteToken000', 4, '900004', 'Tom Becker', 29, 48.0, NULL),
    ('e2eLive2InviteToken000', 5, '900001', 'Jordan Hayes', 6, NULL, NULL)
  ) AS v(token, stint_no, driver_id, driver_name, laps, stop_s, repair_s)
), timed AS (
  SELECT p.*,
    coalesce(sum(p.laps * r.lap_s + 10 + p.stop_s) OVER w, 0) AS start_s,
    1 + coalesce(sum(p.laps) OVER w, 0)::int AS first_lap
  FROM plan p JOIN e2e_race r USING (token)
  WINDOW w AS (PARTITION BY p.token ORDER BY p.stint_no ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
)
SELECT t.*, r.session_key, r.car_idx, r.lap_s,
  r.t0 + make_interval(secs => t.start_s) AS started_at,
  CASE WHEN t.stop_s IS NULL THEN NULL
       ELSE r.t0 + make_interval(secs => t.start_s + t.laps * r.lap_s + 10) END AS entered_at,
  CASE WHEN t.stop_s IS NULL THEN NULL
       ELSE r.t0 + make_interval(secs => t.start_s + t.laps * r.lap_s + 10 + t.stop_s) END AS exited_at
FROM timed t JOIN e2e_race r USING (token);

INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at, ended_at, start_lap, end_lap, laps,
  closed_reason)
SELECT session_key, car_idx, stint_no, driver_id, started_at, entered_at, first_lap,
  CASE WHEN entered_at IS NULL THEN NULL ELSE first_lap + laps - 1 END,
  CASE WHEN entered_at IS NULL THEN NULL ELSE laps END,
  CASE WHEN entered_at IS NULL THEN NULL ELSE 'pit_entry' END
FROM e2e_stints;

-- A driver stays the occupant through their stop; the next one takes over at the pit exit.
INSERT INTO car_occupancy (session_key, car_idx, driver_id, driver_name, started_at, ended_at)
SELECT session_key, car_idx, driver_id, driver_name, started_at,
  lead(started_at) OVER (PARTITION BY session_key ORDER BY stint_no)
FROM e2e_stints;

-- Sebring: Alex's and Priya's contacts, 4x incidents, off track 5 s later, back on 30 s after that. Bathurst has none.
CREATE TEMP TABLE e2e_contacts ON COMMIT DROP AS
SELECT s.*, c.at_s, s.first_lap + c.lap_offset AS lap
FROM e2e_stints s
JOIN (VALUES ('e2eLiveInviteToken0000', 2, 1200, 9), ('e2eLiveInviteToken0000', 3, 1500, 12))
  AS c(token, stint_no, at_s, lap_offset) USING (token, stint_no);

-- Laps a few tenths either side of each driver's pace, which sits about lap_s (Jordan 0.4 s quicker, Alex 0.3 s
-- slower, Priya 0.1 s quicker, Tom 0.2 s slower), and each driver's fuel a lap with a little spread. These cancel out
-- near enough that the forecast's working lap time, the mean of the car's last 10 counted laps, barely moves.
-- Neither pace nor fuel counts: each stint's first lap (an out lap, the race's first included), each finished
-- stint's last lap (an in lap), and Sebring's two contact laps, 6 s slow (outliers).
INSERT INTO laps (session_key, car_idx, lap, lap_time, fuel_used, valid_for_fuel, valid_for_pace, exclusions,
  completed_at, driver_id)
SELECT s.session_key, s.car_idx, s.first_lap + k - 1,
  s.lap_s + d.pace_s + ((s.first_lap + k) * 37 % 9 - 4) * 0.3 + CASE x.kind WHEN 'outlier' THEN 6 ELSE 0 END,
  d.fuel_l + ((s.first_lap + k) * 53 % 7 - 3) * 0.02,
  x.kind IS NULL, x.kind IS NULL,
  CASE x.kind WHEN 'out' THEN '{out_lap,pit_road}' WHEN 'in' THEN '{in_lap,pit_road}'
              WHEN 'outlier' THEN '{outlier}' ELSE '{}' END::text[],
  s.started_at + make_interval(secs => k * s.lap_s),
  s.driver_id
FROM e2e_stints s
JOIN (VALUES ('900001', -0.4, 3.05), ('900002', 0.3, 3.15), ('900003', -0.1, 3.10), ('900004', 0.2, 3.20))
  AS d(driver_id, pace_s, fuel_l) USING (driver_id)
CROSS JOIN generate_series(1, s.laps) AS k
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN k = 1 THEN 'out'
    WHEN s.entered_at IS NOT NULL AND k = s.laps THEN 'in'
    WHEN EXISTS (SELECT 1 FROM e2e_contacts c
                 WHERE c.token = s.token AND c.stint_no = s.stint_no AND c.lap = s.first_lap + k - 1)
      THEN 'outlier'
  END AS kind
) x;

INSERT INTO pit_stops (session_key, car_idx, lap, entered_at, exited_at, duration_s, fuel_before, fuel_after,
  fuel_added, serviced, repair_left_at_entry, opt_repair_left_at_entry, driver_id)
SELECT session_key, car_idx, first_lap + laps, entered_at, exited_at, stop_s, 4.2, 104.0, 99.8, true, repair_s,
  CASE WHEN repair_s IS NULL THEN NULL ELSE 35 END, driver_id
FROM e2e_stints WHERE entered_at IS NOT NULL;


INSERT INTO car_incidents (session_key, car_idx, driver_id, ts, lap, delta, source)
SELECT session_key, car_idx, driver_id, started_at + make_interval(secs => at_s), lap, 4, 'driver'
FROM e2e_contacts;

INSERT INTO race_events (session_key, ts, type, lap, car_idx, payload)
SELECT c.session_key, c.started_at + make_interval(secs => c.at_s + e.after_s), 'hero:status_change', c.lap, c.car_idx,
  jsonb_build_object('carIdx', c.car_idx, 'from', e.from_status, 'to', e.to_status)
FROM e2e_contacts c,
  (VALUES (5, 'racing', 'off_track'), (35, 'off_track', 'racing')) AS e(after_s, from_status, to_status);

COMMIT;

import { expect } from 'chai';
import { SCHEDULE_STATUSES, type ScheduleStatus } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import {
  actorOf,
  can,
  canFlags,
  refusal,
  type ScheduleAction,
  type ScheduleActor,
} from './schedule-access.utils.js';

const OWNER: ScheduleActor = { member: true, owner: true };
const MEMBER: ScheduleActor = { member: true, owner: false };
const STRANGER: ScheduleActor = { member: false, owner: false };
const OWNER_ACTIONS: ScheduleAction[] = ['editSetup', 'setStatus', 'removeMember'];
const EDITABLE: ScheduleStatus[] = ['draft', 'signup_open', 'final'];

const codeOf = (actor: ScheduleActor, action: ScheduleAction, status: ScheduleStatus) =>
  refusal(actor, action, status)?.code ?? null;

describe('schedule access', () => {
  describe('actorOf', () => {
    it(`should know the owner and the members ${TestTypes.UNIT}`, () => {
      expect(actorOf(1, [1, 2], 1)).to.deep.equal(OWNER);
      expect(actorOf(1, [1, 2], 2)).to.deep.equal(MEMBER);
      expect(actorOf(1, [1, 2], 3)).to.deep.equal(STRANGER);
    });
  });

  describe('refusal', () => {
    it(`should hide every schedule from a stranger as not found ${TestTypes.UNIT}`, () => {
      for (const status of SCHEDULE_STATUSES) {
        for (const action of ['view', 'copy', 'delete', ...OWNER_ACTIONS] as ScheduleAction[]) {
          expect(codeOf(STRANGER, action, status), `${action} ${status}`).to.equal('not_found');
        }
      }
    });

    it(`should let every member view, in every status ${TestTypes.UNIT}`, () => {
      for (const status of SCHEDULE_STATUSES) {
        expect(can(MEMBER, 'view', status)).to.equal(true);
        expect(can(OWNER, 'view', status)).to.equal(true);
      }
    });

    it(`should refuse an invited driver the owner's actions as forbidden ${TestTypes.UNIT}`, () => {
      for (const action of ['copy', 'delete', ...OWNER_ACTIONS] as ScheduleAction[]) {
        expect(codeOf(MEMBER, action, 'draft'), action).to.equal('forbidden');
      }
    });

    it(`should let the owner edit while the schedule is not live or completed ${TestTypes.UNIT}`, () => {
      for (const status of EDITABLE) {
        for (const action of OWNER_ACTIONS) {
          expect(can(OWNER, action, status), `${action} ${status}`).to.equal(true);
        }
      }
    });

    it(`should let the owner edit setup and remove drivers while live ${TestTypes.UNIT}`, () => {
      expect(can(OWNER, 'editSetup', 'live')).to.equal(true);
      expect(can(OWNER, 'removeMember', 'live')).to.equal(true);
    });

    it(`should refuse a hand-set status once live ${TestTypes.UNIT}`, () => {
      expect(codeOf(OWNER, 'setStatus', 'live')).to.equal('invalid');
    });

    it(`should make a completed schedule read-only, even for the owner ${TestTypes.UNIT}`, () => {
      for (const action of OWNER_ACTIONS) {
        expect(codeOf(OWNER, action, 'completed'), action).to.equal('read_only');
      }
    });

    it(`should let the owner copy and delete in every status ${TestTypes.UNIT}`, () => {
      for (const status of SCHEDULE_STATUSES) {
        expect(can(OWNER, 'copy', status)).to.equal(true);
        expect(can(OWNER, 'delete', status)).to.equal(true);
      }
    });

    it(`should let every member set positions and their own settings until completed ${TestTypes.UNIT}`, () => {
      for (const action of ['setPosition', 'editOwn'] as ScheduleAction[]) {
        for (const status of [...EDITABLE, 'live'] as ScheduleStatus[]) {
          expect(can(MEMBER, action, status), `${action} ${status}`).to.equal(true);
          expect(can(OWNER, action, status), `${action} ${status}`).to.equal(true);
        }
        expect(codeOf(MEMBER, action, 'completed')).to.equal('read_only');
        expect(codeOf(STRANGER, action, 'draft')).to.equal('not_found');
      }
    });

    it(`should let anyone with the link join, except a completed schedule ${TestTypes.UNIT}`, () => {
      for (const status of EDITABLE) expect(can(STRANGER, 'join', status)).to.equal(true);
      expect(can(STRANGER, 'join', 'live')).to.equal(true);
      expect(codeOf(STRANGER, 'join', 'completed')).to.equal('read_only');
      expect(can(MEMBER, 'join', 'completed')).to.equal(true);
    });
  });

  describe('canFlags', () => {
    it(`should give the owner every flag on a draft ${TestTypes.UNIT}`, () => {
      expect(canFlags(OWNER, 'draft')).to.deep.equal({
        editSetup: true,
        setStatus: true,
        removeMember: true,
        copy: true,
        delete: true,
        setPosition: true,
        editOwn: true,
        generate: true,
        regenerate: true,
        link: true,
        goLive: true,
        endRace: false,
      });
    });

    it(`should give an invited driver only signup and their own settings ${TestTypes.UNIT}`, () => {
      expect(canFlags(MEMBER, 'signup_open')).to.deep.equal({
        editSetup: false,
        setStatus: false,
        removeMember: false,
        copy: false,
        delete: false,
        setPosition: true,
        editOwn: true,
        generate: true,
        regenerate: false,
        link: false,
        goLive: false,
        endRace: false,
      });
    });
  });

  describe('generation', () => {
    it(`should let any member fill the open positions until the race is live ${TestTypes.UNIT}`, () => {
      for (const status of EDITABLE) {
        expect(can(MEMBER, 'generate', status), status).to.equal(true);
        expect(can(OWNER, 'generate', status), status).to.equal(true);
      }
      expect(codeOf(MEMBER, 'generate', 'live')).to.equal('invalid');
      expect(codeOf(MEMBER, 'generate', 'completed')).to.equal('read_only');
      expect(codeOf(STRANGER, 'generate', 'draft')).to.equal('not_found');
    });

    it(`should let only the owner regenerate, until the race is live ${TestTypes.UNIT}`, () => {
      for (const status of EDITABLE) {
        expect(can(OWNER, 'regenerate', status), status).to.equal(true);
        expect(codeOf(MEMBER, 'regenerate', status), status).to.equal('forbidden');
      }
      expect(codeOf(OWNER, 'regenerate', 'live')).to.equal('invalid');
      expect(codeOf(OWNER, 'regenerate', 'completed')).to.equal('read_only');
    });
  });

  describe('the race lifecycle', () => {
    it(`should let the owner link and go live before the race, and end it during ${TestTypes.UNIT}`, () => {
      for (const status of EDITABLE) {
        expect(can(OWNER, 'link', status), status).to.equal(true);
        expect(can(OWNER, 'goLive', status), status).to.equal(true);
        expect(codeOf(OWNER, 'endRace', status), status).to.equal('invalid');
        expect(codeOf(MEMBER, 'link', status), status).to.equal('forbidden');
      }
      expect(can(OWNER, 'endRace', 'live')).to.equal(true);
      expect(codeOf(OWNER, 'link', 'live')).to.equal('invalid');
      expect(codeOf(OWNER, 'goLive', 'live')).to.equal('invalid');
      expect(codeOf(MEMBER, 'endRace', 'live')).to.equal('forbidden');
      for (const action of ['link', 'goLive', 'endRace'] as const) {
        expect(codeOf(OWNER, action, 'completed'), action).to.equal('read_only');
      }
    });
  });
});

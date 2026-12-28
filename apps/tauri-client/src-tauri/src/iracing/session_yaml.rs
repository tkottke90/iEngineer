//! Parse the iRacing session-info YAML into `SessionInfo`.
//!
//! The YAML is large and loosely typed (numbers sometimes quoted, units in
//! strings), so every lookup is defensive: a missing or malformed key yields a
//! default rather than failing the whole parse.

use serde_yaml::Value;

use crate::iracing::types::{CameraGroup, SessionDriver, SessionInfo, TireCompound};

fn get<'a>(v: &'a Value, path: &[&str]) -> Option<&'a Value> {
    path.iter().try_fold(v, |cur, k| cur.get(*k))
}

fn as_string(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

fn as_u32(v: Option<&Value>) -> Option<u32> {
    match v? {
        Value::Number(n) => n.as_u64().map(|n| n as u32),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// Parses numbers that may carry a unit suffix, e.g. `"58.000 l"` or `"1.000 %"`.
fn as_f32_lenient(v: Option<&Value>) -> Option<f32> {
    match v? {
        Value::Number(n) => n.as_f64().map(|n| n as f32),
        Value::String(s) => s.split_whitespace().next()?.parse().ok(),
        _ => None,
    }
}

fn as_i32(v: Option<&Value>) -> Option<i32> {
    match v? {
        Value::Number(n) => n.as_i64().map(|n| n as i32),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// Non-empty trimmed string, else None.
fn as_text(v: Option<&Value>) -> Option<String> {
    as_string(v).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

/// A customer id: iRacing uses -1 (pace car) and 0 for "none".
fn as_user_id(v: Option<&Value>) -> Option<i32> {
    as_i32(v).filter(|n| *n > 0)
}

fn as_bool_flag(v: Option<&Value>) -> bool {
    as_u32(v).map(|n| n != 0).unwrap_or(false)
}

fn current_session_num(doc: &Value) -> Option<i32> {
    as_i32(get(doc, &["SessionInfo", "CurrentSessionNum"]))
}

/// The type of the session that is running (`Practice`, `Open Qualify`, `Race`, ...).
///
/// `WeekendInfo.EventType` describes the whole event, so a race weekend would
/// label its practice and qualifying "Race". `session_num` is the live
/// `SessionNum`; the YAML's own `CurrentSessionNum` is the fallback. When no
/// `Sessions` entry matches, the event type is better than nothing.
fn running_session_type(doc: &Value, session_num: Option<i32>) -> Option<String> {
    let num = session_num.or_else(|| current_session_num(doc))?;
    get(doc, &["SessionInfo", "Sessions"])
        .and_then(Value::as_sequence)?
        .iter()
        .find(|s| as_i32(s.get("SessionNum")) == Some(num))
        .and_then(|s| as_text(s.get("SessionType")))
}

pub fn parse_session_info(
    yaml: &str,
    wall_clock_time: String,
    session_num: Option<i32>,
) -> SessionInfo {
    let doc: Value = serde_yaml::from_str(yaml).unwrap_or(Value::Null);
    let unknown = || "unknown".to_string();

    let player_car_idx = as_u32(get(&doc, &["DriverInfo", "DriverCarIdx"])).unwrap_or(0);
    let player_user_id = as_user_id(get(&doc, &["DriverInfo", "DriverUserID"]));

    let drivers: Vec<SessionDriver> = get(&doc, &["DriverInfo", "Drivers"])
        .and_then(Value::as_sequence)
        .map(|seq| {
            seq.iter()
                .filter_map(|d| {
                    Some(SessionDriver {
                        car_idx: as_u32(d.get("CarIdx"))?,
                        user_name: as_string(d.get("UserName")).unwrap_or_default(),
                        car_number: as_string(d.get("CarNumber")).unwrap_or_default(),
                        team_name: as_string(d.get("TeamName")).unwrap_or_default(),
                        car_class_id: as_u32(d.get("CarClassID")).unwrap_or(0),
                        car_class_short_name: as_string(d.get("CarClassShortName"))
                            .unwrap_or_default(),
                        car_screen_name: as_string(d.get("CarScreenNameShort"))
                            .or_else(|| as_string(d.get("CarScreenName")))
                            .unwrap_or_default(),
                        is_spectator: as_bool_flag(d.get("IsSpectator")),
                        is_pace_car: as_bool_flag(d.get("CarIsPaceCar")),
                        abbrev_name: as_text(d.get("AbbrevName")),
                        irating: as_i32(d.get("IRating")),
                        license_string: as_text(d.get("LicString")),
                        license_sub_level: as_i32(d.get("LicSubLevel")),
                        user_id: as_user_id(d.get("UserID")),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let car_name = drivers
        .iter()
        .find(|d| d.car_idx == player_car_idx)
        .map(|d| d.car_screen_name.clone())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(unknown);

    let camera_groups: Vec<CameraGroup> = get(&doc, &["CameraInfo", "Groups"])
        .and_then(Value::as_sequence)
        .map(|seq| {
            seq.iter()
                .filter_map(|g| {
                    Some(CameraGroup {
                        group_num: as_u32(g.get("GroupNum"))?,
                        group_name: as_string(g.get("GroupName")).unwrap_or_default(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    // An entry without an index or a name cannot be looked up, so it is left out.
    let tire_compounds: Vec<TireCompound> = get(&doc, &["DriverInfo", "DriverTires"])
        .and_then(Value::as_sequence)
        .map(|seq| {
            seq.iter()
                .filter_map(|t| {
                    Some(TireCompound {
                        index: as_u32(t.get("TireIndex"))?,
                        name: as_string(t.get("TireCompoundType")).filter(|n| !n.is_empty())?,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    SessionInfo {
        track_name: as_string(get(&doc, &["WeekendInfo", "TrackName"])).unwrap_or_else(unknown),
        track_display_name: as_text(get(&doc, &["WeekendInfo", "TrackDisplayName"])),
        track_config_name: as_text(get(&doc, &["WeekendInfo", "TrackConfigName"])),
        session_num: session_num.or_else(|| current_session_num(&doc)),
        session_type: running_session_type(&doc, session_num)
            .or_else(|| as_text(get(&doc, &["WeekendInfo", "EventType"])))
            .unwrap_or_else(unknown),
        car_name,
        wall_clock_time,
        player_car_idx,
        session_id: as_u32(get(&doc, &["WeekendInfo", "SessionID"])).unwrap_or(0),
        sub_session_id: as_u32(get(&doc, &["WeekendInfo", "SubSessionID"])).unwrap_or(0),
        fuel_max_ltr: as_f32_lenient(get(&doc, &["DriverInfo", "DriverCarFuelMaxLtr"])),
        max_fuel_pct: as_f32_lenient(get(&doc, &["DriverInfo", "DriverCarMaxFuelPct"])),
        player_user_id,
        drivers,
        camera_groups,
        tire_compounds,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const YAML: &str = r#"
WeekendInfo:
 TrackName: sebring international
 TrackDisplayName: Sebring International Raceway
 TrackConfigName: International
 EventType: Race
 SessionID: 123456
 SubSessionID: 7890123
DriverInfo:
 DriverCarIdx: 1
 DriverUserID: 841653
 DriverCarFuelMaxLtr: 58.000
 DriverCarMaxFuelPct: 1.000
 DriverTires:
 - TireIndex: 0
   TireCompoundType: "Hard"
 - TireIndex: 1
   TireCompoundType: "Wet"
 - TireCompoundType: "No index"
 Drivers:
 - CarIdx: 0
   UserName: Pace Car
   UserID: -1
   CarNumber: "0"
   TeamName: Pace Car
   CarClassID: 11
   CarClassShortName:
   CarScreenNameShort: safety pcporsche911cup
   IsSpectator: 0
   CarIsPaceCar: 1
 - CarIdx: 1
   UserName: Jane Driver
   UserID: 841653
   AbbrevName: Driver, J
   IRating: 2350
   LicString: A 3.41
   LicSubLevel: 341
   CarNumber: "007"
   TeamName: Jane Driver
   CarClassID: 4029
   CarClassShortName: GT3
   CarScreenNameShort: Porsche 911 GT3 R
   IsSpectator: 0
   CarIsPaceCar: 0
CameraInfo:
 Groups:
 - GroupNum: 1
   GroupName: Nose
   Cameras:
   - CameraNum: 1
     CameraName: CamNose
 - GroupNum: 9
   GroupName: TV1
"#;

    #[test]
    fn parses_identity_drivers_cameras_and_fuel() {
        let s = parse_session_info(YAML, "12:00:00".into(), None);
        assert_eq!(s.track_name, "sebring international");
        assert_eq!(s.session_type, "Race");
        assert_eq!(s.session_id, 123456);
        assert_eq!(s.sub_session_id, 7890123);
        assert_eq!(s.player_car_idx, 1);
        assert_eq!(s.fuel_max_ltr, Some(58.0));
        assert_eq!(s.max_fuel_pct, Some(1.0));
        assert_eq!(s.drivers.len(), 2);
        assert!(s.drivers[0].is_pace_car);
        assert_eq!(s.drivers[1].car_number, "007", "leading zeros preserved");
        assert_eq!(s.drivers[1].car_class_short_name, "GT3");
        assert_eq!(
            s.camera_groups,
            vec![
                CameraGroup { group_num: 1, group_name: "Nose".into() },
                CameraGroup { group_num: 9, group_name: "TV1".into() },
            ]
        );
    }

    #[test]
    fn parses_tire_compounds_skipping_entries_without_an_index() {
        let s = parse_session_info(YAML, "12:00:00".into(), None);
        assert_eq!(
            s.tire_compounds,
            vec![
                TireCompound { index: 0, name: "Hard".into() },
                TireCompound { index: 1, name: "Wet".into() },
            ]
        );
    }

    #[test]
    fn parses_v1_1_driver_and_track_fields() {
        let s = parse_session_info(YAML, "12:00:00".into(), None);
        assert_eq!(s.track_display_name.as_deref(), Some("Sebring International Raceway"));
        assert_eq!(s.track_config_name.as_deref(), Some("International"));
        let jane = &s.drivers[1];
        assert_eq!(jane.abbrev_name.as_deref(), Some("Driver, J"));
        assert_eq!(jane.irating, Some(2350));
        assert_eq!(jane.license_string.as_deref(), Some("A 3.41"));
        assert_eq!(jane.license_sub_level, Some(341));
        // The pace car entry has none of them.
        let pace = &s.drivers[0];
        assert_eq!((pace.irating, pace.license_string.as_deref()), (None, None));
    }

    #[test]
    fn parses_v1_2_user_ids() {
        let s = parse_session_info(YAML, "12:00:00".into(), None);
        assert_eq!(s.player_user_id, Some(841653));
        assert_eq!(s.drivers[1].user_id, Some(841653));
        assert_eq!(s.drivers[0].user_id, None, "the pace car's -1 is not a customer id");
        let none = parse_session_info("DriverInfo:\n DriverUserID: 0\n", "00:00:00".into(), None);
        assert_eq!(none.player_user_id, None);
    }

    /// The player's car name comes from the DriverCarIdx entry, not Drivers[0]
    /// (which is usually the pace car).
    #[test]
    fn car_name_is_the_players_car() {
        let s = parse_session_info(YAML, "12:00:00".into(), None);
        assert_eq!(s.car_name, "Porsche 911 GT3 R");
    }

    #[test]
    fn missing_sections_fall_back_to_defaults() {
        let s = parse_session_info("WeekendInfo:\n  TrackName: Okayama\n", "00:00:00".into(), None);
        assert_eq!(s.track_name, "Okayama");
        assert_eq!(s.session_type, "unknown");
        assert_eq!(s.car_name, "unknown");
        assert_eq!(s.session_id, 0);
        assert_eq!(s.fuel_max_ltr, None);
        assert!(s.drivers.is_empty());
        assert!(s.camera_groups.is_empty());
        assert!(s.tire_compounds.is_empty());
    }

    #[test]
    fn unit_suffixed_numbers_parse() {
        let s = parse_session_info(
            "DriverInfo:\n  DriverCarFuelMaxLtr: 104.000 l\n  DriverCarMaxFuelPct: 0.850 %\n",
            "00:00:00".into(),
            None,
        );
        assert_eq!(s.fuel_max_ltr, Some(104.0));
        assert_eq!(s.max_fuel_pct, Some(0.85));
    }

    #[test]
    fn garbage_yaml_does_not_panic() {
        let s = parse_session_info(":::not yaml", "00:00:00".into(), None);
        assert_eq!(s.track_name, "unknown");
    }

    /// A race weekend: `EventType` says Race for the whole event, the entries say
    /// what each session is.
    const WEEKEND: &str = r#"
WeekendInfo:
 EventType: Race
SessionInfo:
 CurrentSessionNum: 1
 Sessions:
 - SessionNum: 0
   SessionType: Practice
 - SessionNum: 1
   SessionType: Open Qualify
 - SessionNum: 2
   SessionType: Race
"#;

    #[test]
    fn session_type_is_the_running_sessions_not_the_events() {
        let t = |n| parse_session_info(WEEKEND, "00:00:00".into(), n).session_type;
        assert_eq!(t(Some(0)), "Practice");
        assert_eq!(t(Some(1)), "Open Qualify");
        assert_eq!(t(Some(2)), "Race");
    }

    #[test]
    fn session_type_falls_back_to_the_yaml_current_session() {
        let s = parse_session_info(WEEKEND, "00:00:00".into(), None);
        assert_eq!(s.session_type, "Open Qualify");
    }

    #[test]
    fn session_type_falls_back_to_event_type_then_unknown() {
        // No entry for session 9.
        let s = parse_session_info(WEEKEND, "00:00:00".into(), Some(9));
        assert_eq!(s.session_type, "Race");
        // No Sessions list at all.
        let s = parse_session_info("WeekendInfo:\n EventType: Test\n", "00:00:00".into(), Some(0));
        assert_eq!(s.session_type, "Test");
        let s = parse_session_info("WeekendInfo:\n TrackName: x\n", "00:00:00".into(), Some(0));
        assert_eq!(s.session_type, "unknown");
    }
}

//! Builds the shared-memory image an `IracingSDK` reads, from an `.ibt` file.
//!
//! An `.ibt` holds only the player's variables, but the hub follows cars
//! through the `CarIdx*` arrays and records nothing for a car without them. So
//! the image carries extra `CarIdx*` variables whose only filled slot is the
//! player's, copied from the player's own variables. Other slots hold the
//! "not in the world" value the hub already skips.

use crate::iracing::defines::{
    IRSDK_STATUS_CONNECTED, NUM_BUF_OFFSET, NUM_VARS_OFFSET, SESSION_INFO_LEN_OFFSET,
    SESSION_INFO_OFFSET_OFFSET, SESSION_INFO_UPDATE_OFFSET, STATUS_OFFSET, TICK_RATE_OFFSET,
    VAR_BUF_OFFSET, VAR_HEADER_OFFSET_OFFSET, VAR_HEADER_SIZE,
};
use crate::iracing::ibt::{read_scalar, IbtFile, IbtVar};
use crate::iracing::sdk::IracingSDK;

/// iRacing's `CarIdx*` arrays have 64 slots.
const SLOTS: usize = 64;

const T_BOOL: i32 = 1;
const T_INT: i32 = 2;
const T_FLOAT: i32 = 4;

/// (synthesised variable, its type, the player variable it is copied from,
/// the value of every other slot). A variable whose source the file lacks is
/// left out rather than invented.
const SYNTH: [(&str, i32, &str, f64); 10] = [
    ("CarIdxLapDistPct", T_FLOAT, "LapDistPct", -1.0),
    ("CarIdxLapCompleted", T_INT, "LapCompleted", -1.0),
    ("CarIdxLap", T_INT, "Lap", -1.0),
    ("CarIdxOnPitRoad", T_BOOL, "OnPitRoad", 0.0),
    ("CarIdxLastLapTime", T_FLOAT, "LapLastLapTime", -1.0),
    ("CarIdxBestLapTime", T_FLOAT, "LapBestLapTime", -1.0),
    ("CarIdxPosition", T_INT, "PlayerCarPosition", 0.0),
    ("CarIdxClassPosition", T_INT, "PlayerCarClassPosition", 0.0),
    ("CarIdxTrackSurface", T_INT, "PlayerTrackSurface", -1.0),
    ("CarIdxTireCompound", T_INT, "PlayerTireCompound", -1.0),
];

struct Synth {
    dst: usize,
    var_type: i32,
    src: IbtVar,
    unset: f64,
}

pub struct ReplayImage {
    sdk: IracingSDK,
    /// Bytes of one file record; the synthesised arrays follow it in the image's record.
    file_rec_len: usize,
    /// The image's record: the file record plus the synthesised arrays.
    total_rec_len: usize,
    player_slot: usize,
    synth: Vec<Synth>,
}

fn put_i32(buf: &mut [u8], at: usize, v: i32) {
    buf[at..at + 4].copy_from_slice(&v.to_le_bytes());
}

impl ReplayImage {
    pub fn new(ibt: &IbtFile, player_car_idx: u32) -> Self {
        let file_rec_len = ibt.record_len();
        let player_slot = player_car_idx as usize;
        let slots = SLOTS.max(player_slot + 1);

        // Which arrays can be filled, and where they sit after the file record.
        let mut synth = Vec::new();
        let mut headers = Vec::new();
        let mut dst = file_rec_len.div_ceil(8) * 8;
        for (name, var_type, source, unset) in SYNTH {
            let Some(src) = ibt.var(source) else { continue };
            if ibt.var(name).is_some() {
                continue; // the file already has it
            }
            let elem = if var_type == T_BOOL { 1 } else { 4 };
            let mut h = vec![0u8; VAR_HEADER_SIZE];
            put_i32(&mut h, 0, var_type);
            put_i32(&mut h, 4, dst as i32);
            put_i32(&mut h, 8, slots as i32);
            h[16..16 + name.len()].copy_from_slice(name.as_bytes());
            headers.extend_from_slice(&h);
            synth.push(Synth { dst, var_type, src: src.clone(), unset });
            dst += (slots * elem).div_ceil(8) * 8;
        }
        let total_rec_len = dst;

        // Header (to the end of the varBuf array), variable table, YAML, record buffer.
        let table_off = 128;
        let num_vars = ibt.var_table.len() / VAR_HEADER_SIZE + synth.len();
        let yaml_off = table_off + num_vars * VAR_HEADER_SIZE;
        let buf_off = (yaml_off + ibt.yaml.len()).div_ceil(8) * 8;
        let mut data = vec![0u8; buf_off + total_rec_len];
        put_i32(&mut data, 0, 2);
        put_i32(&mut data, STATUS_OFFSET, IRSDK_STATUS_CONNECTED);
        put_i32(&mut data, TICK_RATE_OFFSET, ibt.tick_rate() as i32);
        put_i32(&mut data, SESSION_INFO_UPDATE_OFFSET, 1);
        put_i32(&mut data, SESSION_INFO_LEN_OFFSET, ibt.yaml.len() as i32);
        put_i32(&mut data, SESSION_INFO_OFFSET_OFFSET, yaml_off as i32);
        put_i32(&mut data, NUM_VARS_OFFSET, num_vars as i32);
        put_i32(&mut data, VAR_HEADER_OFFSET_OFFSET, table_off as i32);
        put_i32(&mut data, 32, 1);
        put_i32(&mut data, NUM_BUF_OFFSET, 1);
        put_i32(&mut data, 36, total_rec_len as i32);
        put_i32(&mut data, VAR_BUF_OFFSET, 1); // tickCount
        put_i32(&mut data, VAR_BUF_OFFSET + 4, buf_off as i32);
        data[table_off..table_off + ibt.var_table.len()].copy_from_slice(&ibt.var_table);
        let synth_at = table_off + ibt.var_table.len();
        data[synth_at..synth_at + headers.len()].copy_from_slice(&headers);
        data[yaml_off..yaml_off + ibt.yaml.len()].copy_from_slice(&ibt.yaml);

        Self { sdk: IracingSDK::from_image(data), file_rec_len, total_rec_len, player_slot, synth }
    }

    /// Make `record` (one file record) the current tick, with the given
    /// session-info update counter.
    pub fn load_record(&mut self, record: &[u8], session_update: i32) {
        self.sdk.set_session_info_update(session_update);
        let buf = self.sdk.record_mut(self.total_rec_len);
        let n = record.len().min(self.file_rec_len);
        buf[..n].copy_from_slice(&record[..n]);

        for s in &self.synth {
            let value = read_scalar(&record[..n], &s.src);
            let slots = SLOTS.max(self.player_slot + 1);
            for slot in 0..slots {
                let v = if slot == self.player_slot { value.unwrap_or(s.unset) } else { s.unset };
                match s.var_type {
                    T_BOOL => buf[s.dst + slot] = (v != 0.0) as u8,
                    T_INT => buf[s.dst + slot * 4..s.dst + slot * 4 + 4]
                        .copy_from_slice(&(v as i32).to_le_bytes()),
                    _ => buf[s.dst + slot * 4..s.dst + slot * 4 + 4]
                        .copy_from_slice(&(v as f32).to_le_bytes()),
                }
            }
        }
    }

    /// A copy to read from. The per-tick cost is the image size, which is small
    /// next to the 60 Hz publish it feeds.
    pub fn snapshot(&self) -> IracingSDK {
        self.sdk.clone()
    }

    #[cfg(test)]
    pub fn sdk_mut(&mut self) -> &mut IracingSDK {
        &mut self.sdk
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::iracing::ibt::testutil::*;
    use crate::iracing::types::TelemetryValue;

    fn field(sdk: &mut IracingSDK, name: &str) -> Option<TelemetryValue> {
        sdk.enumerate_vars().into_iter().find(|f| f.name == name).map(|f| f.value)
    }

    fn open(t: &TestIbt, tag: &str, recs: Vec<Vec<u8>>) -> IbtFile {
        IbtFile::open(&write_temp(tag, &t.bytes(&recs))).unwrap()
    }

    #[test]
    fn serves_the_file_as_a_connected_sdk_with_the_session_yaml() {
        let t = TestIbt::new(&[("SessionNum", 2)]);
        let rec = t.record(&[("Lap", 4.0), ("FuelLevel", 31.5), ("SessionNum", 1.0)]);
        let ibt = open(&t, "img", vec![rec.clone()]);
        let mut img = ReplayImage::new(&ibt, 3);
        img.load_record(&rec, 1);
        let mut sdk = img.snapshot();
        assert!(sdk.is_connected());
        assert!(sdk.read_session_info().unwrap().contains("test track"));
        assert!(matches!(field(&mut sdk, "Lap"), Some(TelemetryValue::Int(4))));
        assert!(matches!(field(&mut sdk, "FuelLevel"), Some(TelemetryValue::Float(f)) if f == 31.5));
        assert_eq!(sdk.read_var_int("SessionNum"), Some(1));
    }

    #[test]
    fn only_the_players_slot_is_filled_in_the_car_idx_arrays() {
        let t = TestIbt::new(&[("LapLastLapTime", 4), ("PlayerCarPosition", 2)]);
        let rec = t.record(&[
            ("LapCompleted", 6.0),
            ("Lap", 7.0),
            ("LapDistPct", 0.25),
            ("OnPitRoad", 1.0),
            ("LapLastLapTime", 91.5),
            ("PlayerCarPosition", 2.0),
        ]);
        let ibt = open(&t, "arrays", vec![rec.clone()]);
        let mut img = ReplayImage::new(&ibt, 3);
        img.load_record(&rec, 1);
        let mut sdk = img.snapshot();

        let Some(TelemetryValue::IntArray(done)) = field(&mut sdk, "CarIdxLapCompleted") else {
            panic!("CarIdxLapCompleted should be an int array");
        };
        assert_eq!(done.len(), 64);
        assert_eq!(done[3], 6);
        assert!(done.iter().enumerate().all(|(i, v)| i == 3 || *v == -1), "others are not in the world");

        let Some(TelemetryValue::FloatArray(pct)) = field(&mut sdk, "CarIdxLapDistPct") else {
            panic!("CarIdxLapDistPct should be a float array");
        };
        assert_eq!(pct[3], 0.25);
        assert_eq!(pct[0], -1.0);

        let Some(TelemetryValue::FloatArray(last)) = field(&mut sdk, "CarIdxLastLapTime") else {
            panic!("CarIdxLastLapTime should be a float array");
        };
        assert_eq!((last[3], last[4]), (91.5, -1.0));

        let Some(TelemetryValue::IntArray(pos)) = field(&mut sdk, "CarIdxPosition") else {
            panic!("CarIdxPosition should be an int array");
        };
        assert_eq!((pos[3], pos[0]), (2, 0), "no position is 0, which the hub reads as unknown");
        assert!(field(&mut sdk, "CarIdxOnPitRoad").is_some());
    }

    #[test]
    fn a_variable_the_file_cannot_source_is_left_out_not_invented() {
        let t = TestIbt::new(&[]); // no LapLastLapTime, PlayerCarPosition, ...
        let rec = t.record(&[]);
        let ibt = open(&t, "omit", vec![rec.clone()]);
        let mut img = ReplayImage::new(&ibt, 0);
        img.load_record(&rec, 1);
        let mut sdk = img.snapshot();
        assert!(field(&mut sdk, "CarIdxLapCompleted").is_some());
        assert!(field(&mut sdk, "CarIdxLastLapTime").is_none());
        assert!(field(&mut sdk, "CarIdxPosition").is_none());
    }

    #[test]
    fn loading_the_next_record_updates_values_and_the_session_counter() {
        let t = TestIbt::new(&[]);
        let a = t.record(&[("LapCompleted", 1.0)]);
        let b = t.record(&[("LapCompleted", 2.0)]);
        let ibt = open(&t, "tick", vec![a.clone(), b.clone()]);
        let mut img = ReplayImage::new(&ibt, 5);
        img.load_record(&a, 1);
        assert_eq!(img.snapshot().session_info_update(), 1);
        img.load_record(&b, 2);
        let mut sdk = img.snapshot();
        assert_eq!(sdk.session_info_update(), 2);
        let Some(TelemetryValue::IntArray(done)) = field(&mut sdk, "CarIdxLapCompleted") else {
            panic!()
        };
        assert_eq!(done[5], 2);
    }

    #[test]
    fn a_player_index_beyond_64_still_fits() {
        let t = TestIbt::new(&[]);
        let rec = t.record(&[("LapCompleted", 3.0)]);
        let ibt = open(&t, "wide", vec![rec.clone()]);
        let mut img = ReplayImage::new(&ibt, 70);
        img.load_record(&rec, 1);
        let mut sdk = img.snapshot();
        let Some(TelemetryValue::IntArray(done)) = field(&mut sdk, "CarIdxLapCompleted") else {
            panic!()
        };
        assert_eq!((done.len(), done[70]), (71, 3));
    }
}

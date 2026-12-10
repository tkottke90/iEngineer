//! Reader for iRacing disk-telemetry (`.ibt`) files.
//!
//! An `.ibt` is the shared-memory layout written to disk: a header, the
//! variable table, one session-info YAML snapshot taken when logging started,
//! then fixed-size records, one per tick. Files run to hundreds of MB, so only
//! the header, table and YAML are held in memory and records are read in
//! ranges.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use crate::iracing::defines::VAR_HEADER_SIZE;

/// irsdk_header (112 bytes) followed by the disk sub-header (32 bytes).
pub const IBT_HEADER_SIZE: usize = 144;

/// Without these the hub cannot follow laps, fuel or pit state, so a file that
/// lacks one is refused with its name rather than replayed half-empty.
pub const REQUIRED_VARS: [&str; 7] = [
    "SessionTime",
    "Lap",
    "LapCompleted",
    "LapDistPct",
    "FuelLevel",
    "OnPitRoad",
    "IsOnTrack",
];

/// Variables the hub reads that a file may lack. Their absence degrades the
/// replay (the field is simply missing from the frame), so it is reported, not refused.
const USEFUL_VARS: [&str; 12] = [
    "SessionNum",
    "SessionState",
    "SessionFlags",
    "PlayerCarIdx",
    "LapLastLapTime",
    "LapBestLapTime",
    "PlayerCarInPitStall",
    "PitstopActive",
    "PitSvFlags",
    "PlayerCarMyIncidentCount",
    "SessionTimeRemain",
    "SessionLapsRemain",
];

#[derive(Debug, Clone, PartialEq)]
pub enum IbtError {
    /// The file could not be opened or read (detail from the OS).
    Unreadable(String),
    TooSmall,
    NotAnIbt,
    VarTableTruncated,
    NoSessionInfo,
    NoRecords,
    MissingVariables(Vec<String>),
    /// The file ended before a record that the header promised.
    Truncated,
}

impl std::fmt::Display for IbtError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unreadable(why) => write!(f, "The file could not be read: {why}"),
            Self::TooSmall => write!(f, "This file is too small to be an iRacing telemetry (.ibt) file."),
            Self::NotAnIbt => write!(f, "This does not look like an iRacing telemetry (.ibt) file."),
            Self::VarTableTruncated => write!(f, "The file is damaged: its variable table is cut short."),
            Self::NoSessionInfo => write!(f, "The file has no session information, so the track and car are unknown."),
            Self::NoRecords => write!(f, "The file contains no telemetry records."),
            Self::MissingVariables(names) => write!(
                f,
                "The file does not record {}, which the replay needs.",
                names.join(", ")
            ),
            Self::Truncated => write!(f, "The file ended unexpectedly; it may be damaged or still being written."),
        }
    }
}

impl std::error::Error for IbtError {}

#[derive(Debug, Clone)]
pub struct IbtHeader {
    pub tick_rate: i32,
    pub session_info_len: i32,
    pub session_info_offset: i32,
    pub num_vars: i32,
    pub var_header_offset: i32,
    pub buf_len: i32,
    pub buf_offset: i32,
    pub record_count: i32,
}

#[derive(Debug, Clone)]
pub struct IbtVar {
    pub name: String,
    /// irsdk type: 0 char, 1 bool, 2 int, 3 bitfield, 4 float, 5 double.
    pub var_type: i32,
    /// Byte offset inside a record.
    pub offset: usize,
    pub count: usize,
}

impl IbtVar {
    pub fn elem_size(&self) -> usize {
        match self.var_type {
            0 | 1 => 1,
            5 => 8,
            _ => 4,
        }
    }
}

pub struct IbtFile {
    file: File,
    pub header: IbtHeader,
    pub vars: Vec<IbtVar>,
    /// The variable table exactly as stored (`num_vars` × 144 bytes).
    pub var_table: Vec<u8>,
    /// The session YAML bytes exactly as stored (not decoded: the SDK reader decodes them).
    pub yaml: Vec<u8>,
    /// Records that are actually in the file. The header count is 0 or stale in
    /// a file that was still being written, so the file size wins when smaller.
    pub records: u64,
}

fn i32_at(b: &[u8], o: usize) -> i32 {
    i32::from_le_bytes(b[o..o + 4].try_into().unwrap())
}

fn c_string(b: &[u8]) -> String {
    let end = b.iter().position(|&c| c == 0).unwrap_or(b.len());
    String::from_utf8_lossy(&b[..end]).into_owned()
}

fn io_err(e: std::io::Error) -> IbtError {
    match e.kind() {
        std::io::ErrorKind::UnexpectedEof => IbtError::Truncated,
        _ => IbtError::Unreadable(e.to_string()),
    }
}

fn read_exact_at(file: &mut File, pos: u64, len: usize) -> Result<Vec<u8>, IbtError> {
    file.seek(SeekFrom::Start(pos)).map_err(io_err)?;
    let mut buf = vec![0u8; len];
    file.read_exact(&mut buf).map_err(io_err)?;
    Ok(buf)
}

impl IbtFile {
    pub fn open(path: &Path) -> Result<Self, IbtError> {
        let mut file = File::open(path).map_err(io_err)?;
        let meta = file.metadata().map_err(io_err)?;
        if !meta.is_file() {
            return Err(IbtError::Unreadable("it is not a file".into()));
        }
        let size = meta.len();
        if size < IBT_HEADER_SIZE as u64 {
            return Err(IbtError::TooSmall);
        }

        let h = read_exact_at(&mut file, 0, IBT_HEADER_SIZE)?;
        let header = IbtHeader {
            tick_rate: i32_at(&h, 8),
            session_info_len: i32_at(&h, 16),
            session_info_offset: i32_at(&h, 20),
            num_vars: i32_at(&h, 24),
            var_header_offset: i32_at(&h, 28),
            buf_len: i32_at(&h, 36),
            buf_offset: i32_at(&h, 52),
            record_count: i32_at(&h, 140),
        };
        let plausible = header.tick_rate > 0
            && header.tick_rate <= 360
            && header.num_vars > 0
            && header.num_vars < 10_000
            && header.buf_len > 0
            && header.buf_len < 1_000_000
            && header.session_info_len >= 0
            && header.session_info_offset > 0
            && header.var_header_offset > 0
            && header.buf_offset > 0;
        if !plausible {
            return Err(IbtError::NotAnIbt);
        }

        let table_len = header.num_vars as usize * VAR_HEADER_SIZE;
        if header.var_header_offset as u64 + table_len as u64 > size {
            return Err(IbtError::VarTableTruncated);
        }
        let var_table = read_exact_at(&mut file, header.var_header_offset as u64, table_len)?;
        let mut vars = Vec::with_capacity(header.num_vars as usize);
        for chunk in var_table.chunks_exact(VAR_HEADER_SIZE) {
            let var_type = i32_at(chunk, 0);
            let name = c_string(&chunk[16..48]);
            if !(0..=5).contains(&var_type) || name.is_empty() {
                continue;
            }
            vars.push(IbtVar {
                name,
                var_type,
                offset: i32_at(chunk, 4).max(0) as usize,
                count: i32_at(chunk, 8).max(1) as usize,
            });
        }

        if header.session_info_len == 0
            || header.session_info_offset as u64 + header.session_info_len as u64 > size
        {
            return Err(IbtError::NoSessionInfo);
        }
        let yaml = read_exact_at(
            &mut file,
            header.session_info_offset as u64,
            header.session_info_len as usize,
        )?;
        if yaml.iter().all(|&b| b == 0) {
            return Err(IbtError::NoSessionInfo);
        }

        let available = size.saturating_sub(header.buf_offset as u64) / header.buf_len as u64;
        let records = if header.record_count > 0 {
            available.min(header.record_count as u64)
        } else {
            available
        };
        if records == 0 {
            return Err(IbtError::NoRecords);
        }

        let ibt = Self { file, header, vars, var_table, yaml, records };

        let missing: Vec<String> = REQUIRED_VARS
            .iter()
            .filter(|n| !ibt.has_in_record(n))
            .map(|n| n.to_string())
            .collect();
        if !missing.is_empty() {
            return Err(IbtError::MissingVariables(missing));
        }
        Ok(ibt)
    }

    pub fn var(&self, name: &str) -> Option<&IbtVar> {
        self.vars.iter().find(|v| v.name == name)
    }

    /// A variable that exists and lies inside the record, so reads cannot run off its end.
    fn has_in_record(&self, name: &str) -> bool {
        self.var(name)
            .map(|v| v.offset + v.elem_size() * v.count <= self.header.buf_len as usize)
            .unwrap_or(false)
    }

    /// Useful variables this file does not carry, for the import summary.
    pub fn missing_useful(&self) -> Vec<String> {
        USEFUL_VARS
            .iter()
            .filter(|n| !self.has_in_record(n))
            .map(|n| n.to_string())
            .collect()
    }

    pub fn record_len(&self) -> usize {
        self.header.buf_len as usize
    }

    pub fn tick_rate(&self) -> u32 {
        self.header.tick_rate as u32
    }

    /// `count` consecutive records starting at `start`, concatenated. The range
    /// is clamped to the records in the file.
    pub fn read_records(&mut self, start: u64, count: u64) -> Result<Vec<u8>, IbtError> {
        let end = (start + count).min(self.records);
        if start >= end {
            return Ok(Vec::new());
        }
        let len = self.record_len();
        read_exact_at(
            &mut self.file,
            self.header.buf_offset as u64 + start * len as u64,
            (end - start) as usize * len,
        )
    }

    /// Read one numeric variable from a record.
    pub fn read_f64(&self, record: &[u8], name: &str) -> Option<f64> {
        read_scalar(record, self.var(name)?)
    }
}

/// A scalar variable (or the first element of an array) as a number.
pub fn read_scalar(record: &[u8], v: &IbtVar) -> Option<f64> {
    let b = record.get(v.offset..v.offset + v.elem_size())?;
    Some(match v.var_type {
        1 => b[0] as f64,
        2 => i32::from_le_bytes(b.try_into().ok()?) as f64,
        3 => u32::from_le_bytes(b.try_into().ok()?) as f64,
        4 => f32::from_le_bytes(b.try_into().ok()?) as f64,
        5 => f64::from_le_bytes(b.try_into().ok()?),
        _ => return None,
    })
}

#[cfg(test)]
pub(crate) mod testutil {
    //! Builds small synthetic `.ibt` files; no real recording is committed.
    use super::*;

    pub struct TestIbt {
        pub vars: Vec<(String, i32, usize)>, // name, irsdk type, count
        pub yaml: String,
        pub tick_rate: i32,
        /// Written to the header; set 0 to model a file still being written.
        pub header_record_count: i32,
    }

    pub const ALL_REQUIRED: [(&str, i32); 7] = [
        ("SessionTime", 5),
        ("Lap", 2),
        ("LapCompleted", 2),
        ("LapDistPct", 4),
        ("FuelLevel", 4),
        ("OnPitRoad", 1),
        ("IsOnTrack", 1),
    ];

    impl TestIbt {
        pub fn new(extra: &[(&str, i32)]) -> Self {
            let vars = ALL_REQUIRED
                .iter()
                .chain(extra.iter())
                .map(|(n, t)| (n.to_string(), *t, 1usize))
                .collect();
            Self {
                vars,
                yaml: "WeekendInfo:\n TrackName: test track\n".into(),
                tick_rate: 60,
                header_record_count: -1, // -1: use the real count
            }
        }

        fn layout(&self) -> (Vec<usize>, usize) {
            let mut off = 0;
            let mut offsets = vec![];
            for (_, t, c) in &self.vars {
                offsets.push(off);
                off += match t {
                    0 | 1 => 1,
                    5 => 8,
                    _ => 4,
                } * c;
            }
            (offsets, off.div_ceil(4) * 4)
        }

        pub fn record_len(&self) -> usize {
            self.layout().1
        }

        /// One record with the named scalars set; the rest stay zero.
        pub fn record(&self, values: &[(&str, f64)]) -> Vec<u8> {
            let (offsets, len) = self.layout();
            let mut rec = vec![0u8; len];
            for (name, val) in values {
                let i = self.vars.iter().position(|(n, _, _)| n == name).expect("var in layout");
                let o = offsets[i];
                match self.vars[i].1 {
                    1 => rec[o] = (*val != 0.0) as u8,
                    2 => rec[o..o + 4].copy_from_slice(&(*val as i32).to_le_bytes()),
                    3 => rec[o..o + 4].copy_from_slice(&(*val as u32).to_le_bytes()),
                    4 => rec[o..o + 4].copy_from_slice(&(*val as f32).to_le_bytes()),
                    5 => rec[o..o + 8].copy_from_slice(&val.to_le_bytes()),
                    _ => unreachable!(),
                }
            }
            rec
        }

        pub fn bytes(&self, records: &[Vec<u8>]) -> Vec<u8> {
            let (offsets, rec_len) = self.layout();
            let table_off = IBT_HEADER_SIZE;
            let yaml_off = table_off + self.vars.len() * VAR_HEADER_SIZE;
            let buf_off = yaml_off + self.yaml.len();
            let mut out = vec![0u8; buf_off];
            let put = |out: &mut Vec<u8>, o: usize, v: i32| out[o..o + 4].copy_from_slice(&v.to_le_bytes());
            put(&mut out, 0, 2);
            put(&mut out, 4, 1);
            put(&mut out, 8, self.tick_rate);
            put(&mut out, 16, self.yaml.len() as i32);
            put(&mut out, 20, yaml_off as i32);
            put(&mut out, 24, self.vars.len() as i32);
            put(&mut out, 28, table_off as i32);
            put(&mut out, 32, 1);
            put(&mut out, 36, rec_len as i32);
            put(&mut out, 52, buf_off as i32);
            let count = if self.header_record_count < 0 {
                records.len() as i32
            } else {
                self.header_record_count
            };
            put(&mut out, 140, count);
            for (i, (name, t, c)) in self.vars.iter().enumerate() {
                let o = table_off + i * VAR_HEADER_SIZE;
                put(&mut out, o, *t);
                put(&mut out, o + 4, offsets[i] as i32);
                put(&mut out, o + 8, *c as i32);
                out[o + 16..o + 16 + name.len()].copy_from_slice(name.as_bytes());
            }
            out[yaml_off..yaml_off + self.yaml.len()].copy_from_slice(self.yaml.as_bytes());
            for r in records {
                out.extend_from_slice(r);
            }
            out
        }
    }

    pub fn write_temp(tag: &str, bytes: &[u8]) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("ibt-test-{}-{tag}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.ibt");
        std::fs::write(&path, bytes).unwrap();
        path
    }
}

#[cfg(test)]
mod tests {
    use super::testutil::*;
    use super::*;

    fn recs(t: &TestIbt, n: usize) -> Vec<Vec<u8>> {
        (0..n).map(|i| t.record(&[("Lap", i as f64), ("FuelLevel", 40.0 - i as f64)])).collect()
    }

    #[test]
    fn opens_and_reads_records_in_ranges() {
        let t = TestIbt::new(&[("SessionNum", 2)]);
        let bytes = t.bytes(&recs(&t, 10));
        let mut ibt = IbtFile::open(&write_temp("ok", &bytes)).unwrap();
        assert_eq!(ibt.records, 10);
        assert_eq!(ibt.tick_rate(), 60);
        assert!(ibt.var("SessionNum").is_some());
        let two = ibt.read_records(3, 2).unwrap();
        assert_eq!(two.len(), 2 * ibt.record_len());
        let first = &two[..ibt.record_len()];
        assert_eq!(ibt.read_f64(first, "Lap"), Some(3.0));
        assert_eq!(ibt.read_f64(first, "FuelLevel"), Some(37.0));
        // Ranges past the end are clamped, not errors.
        assert_eq!(ibt.read_records(9, 5).unwrap().len(), ibt.record_len());
        assert!(ibt.read_records(10, 5).unwrap().is_empty());
    }

    #[test]
    fn a_file_still_being_written_uses_the_records_present() {
        let mut t = TestIbt::new(&[]);
        t.header_record_count = 0;
        let ibt = IbtFile::open(&write_temp("live", &t.bytes(&recs(&t, 7)))).unwrap();
        assert_eq!(ibt.records, 7);
        // A stale header count larger than the file is capped.
        t.header_record_count = 500;
        let ibt = IbtFile::open(&write_temp("stale", &t.bytes(&recs(&t, 7)))).unwrap();
        assert_eq!(ibt.records, 7);
    }

    #[test]
    fn reports_useful_variables_the_file_lacks() {
        let t = TestIbt::new(&[("SessionNum", 2)]);
        let ibt = IbtFile::open(&write_temp("useful", &t.bytes(&recs(&t, 1)))).unwrap();
        let missing = ibt.missing_useful();
        assert!(!missing.contains(&"SessionNum".to_string()));
        assert!(missing.contains(&"PitSvFlags".to_string()));
    }

    fn open_err(tag: &str, bytes: &[u8]) -> IbtError {
        match IbtFile::open(&write_temp(tag, bytes)) {
            Ok(_) => panic!("expected an error"),
            Err(e) => e,
        }
    }

    #[test]
    fn rejects_bad_files_with_plain_errors() {
        assert!(matches!(
            IbtFile::open(Path::new("/definitely/not/here.ibt")),
            Err(IbtError::Unreadable(_))
        ));
        assert!(matches!(
            IbtFile::open(&std::env::temp_dir()),
            Err(IbtError::Unreadable(_))
        ));
        assert_eq!(open_err("empty", &[]), IbtError::TooSmall);
        assert_eq!(open_err("small", &[1u8; 100]), IbtError::TooSmall);
        assert_eq!(open_err("text", "hello world ".repeat(40).as_bytes()), IbtError::NotAnIbt);

        let t = TestIbt::new(&[]);
        let good = t.bytes(&recs(&t, 3));
        // Header only: the variable table is past the end of the file.
        assert_eq!(open_err("novars", &good[..IBT_HEADER_SIZE + 10]), IbtError::VarTableTruncated);
        // Everything but the records.
        let no_records = t.bytes(&[]);
        assert_eq!(open_err("norec", &no_records), IbtError::NoRecords);
        // A blank YAML.
        let mut blank = t.bytes(&recs(&t, 3));
        let yaml_off = IBT_HEADER_SIZE + t.vars.len() * VAR_HEADER_SIZE;
        blank[yaml_off..yaml_off + t.yaml.len()].fill(0);
        assert_eq!(open_err("noyaml", &blank), IbtError::NoSessionInfo);
    }

    #[test]
    fn names_the_required_variables_that_are_missing() {
        let mut t = TestIbt::new(&[]);
        t.vars.retain(|(n, _, _)| n != "FuelLevel" && n != "OnPitRoad");
        let err = open_err("missing", &t.bytes(&[t.record(&[])]));
        assert_eq!(
            err,
            IbtError::MissingVariables(vec!["FuelLevel".into(), "OnPitRoad".into()])
        );
        let msg = err.to_string();
        assert!(msg.contains("FuelLevel, OnPitRoad"), "{msg}");
    }

    #[test]
    fn a_truncated_record_is_not_counted() {
        let t = TestIbt::new(&[]);
        let mut bytes = t.bytes(&recs(&t, 4));
        bytes.truncate(bytes.len() - 3); // the last record is cut
        let ibt = IbtFile::open(&write_temp("cut", &bytes)).unwrap();
        assert_eq!(ibt.records, 3);
    }
}

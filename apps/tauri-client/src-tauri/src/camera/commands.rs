//! iRacing camera switching via the SDK broadcast message (Windows only).
//!
//! iRacing listens for the registered window message `IRSDK_BROADCASTMSG`,
//! broadcast to all top-level windows. Parameters are packed as
//! `wParam = MAKELONG(msg, var1)` and `lParam = MAKELONG(var2, var3)`, matching
//! the official SDK (`irsdk_broadcastMsg`) and pyirsdk.

use crate::iracing::defines::{
    IRSDK_BROADCAST_CAM_SET_STATE, IRSDK_BROADCAST_CAM_SWITCH_NUM, IRSDK_BROADCAST_CAM_SWITCH_POS,
    IRSDK_CAMERA_UI_HIDDEN, IRSDK_CS_FOCUS_AT_EXCITING, IRSDK_CS_FOCUS_AT_INCIDENT,
};
use crate::contracts::camera::CameraTarget;

/// True when this build can switch cameras.
pub const CAMERA_SUPPORTED: bool = cfg!(target_os = "windows");

#[derive(Debug, PartialEq)]
pub enum CameraError {
    Unsupported,
    InvalidCarNumber,
    Send(String),
}

impl std::fmt::Display for CameraError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unsupported => write!(f, "camera control is only supported on Windows"),
            Self::InvalidCarNumber => write!(f, "invalid car number"),
            Self::Send(e) => write!(f, "broadcast failed: {e}"),
        }
    }
}

/// Encode a displayed car number the way iRacing expects. Leading zeros are
/// significant ("007" ≠ "7") and are encoded in the thousands, as in pyirsdk's
/// `_pad_car_num`: `num + 1000 * (digits_without_zeros + leading_zeros)`.
pub fn pad_car_number(car_number: &str) -> Option<u16> {
    if car_number.is_empty() || car_number.len() > 3 || !car_number.chars().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    let num: u32 = car_number.parse().ok()?;
    let len = car_number.len();
    let mut zeros = len - car_number.trim_start_matches('0').len();
    // "0" / "00" / "000": the last zero is the number itself, not padding.
    if zeros > 0 && zeros == len {
        zeros -= 1;
    }
    if zeros == 0 {
        return Some(num as u16);
    }
    let num_place = if num > 99 {
        3
    } else if num > 9 {
        2
    } else {
        1
    };
    Some((num + 1000 * (num_place + zeros as u32)) as u16)
}

/// Pack broadcast parameters into (wParam, lParam).
pub fn pack_broadcast(msg: u32, var1: u16, var2: u16, var3: u16) -> (usize, isize) {
    let wparam = (msg as usize & 0xFFFF) | ((var1 as usize) << 16);
    let lparam = (var2 as isize) | ((var3 as isize) << 16);
    (wparam, lparam)
}

/// `CamCameraState` with only the hidden-interface bit changed.
pub fn with_ui_visible(state: u32, visible: bool) -> u16 {
    let next = if visible {
        state & !IRSDK_CAMERA_UI_HIDDEN
    } else {
        state | IRSDK_CAMERA_UI_HIDDEN
    };
    next as u16
}

/// The `irsdk_csMode` for a target, as the unsigned word the broadcast carries.
pub fn focus_mode(target: CameraTarget) -> u16 {
    (match target {
        CameraTarget::Exciting => IRSDK_CS_FOCUS_AT_EXCITING,
        CameraTarget::Incident => IRSDK_CS_FOCUS_AT_INCIDENT,
    }) as u16
}

pub struct CameraController;

impl CameraController {
    /// Point the camera at `car_number` using camera `group`/`camera`
    /// (`camera` 0 = active camera in the group).
    pub fn switch_camera(&self, car_number: &str, group: u16, camera: u16) -> Result<(), CameraError> {
        let padded = pad_car_number(car_number).ok_or(CameraError::InvalidCarNumber)?;
        let (wparam, lparam) =
            pack_broadcast(IRSDK_BROADCAST_CAM_SWITCH_NUM, padded, group, camera);
        send_broadcast(wparam, lparam)
    }

    /// Let iRacing follow the car it picks for `target`, using camera `group`/`camera`.
    pub fn follow(&self, target: CameraTarget, group: u16, camera: u16) -> Result<(), CameraError> {
        let (wparam, lparam) =
            pack_broadcast(IRSDK_BROADCAST_CAM_SWITCH_POS, focus_mode(target), group, camera);
        send_broadcast(wparam, lparam)
    }

    /// Show or hide iRacing's interface, given the camera state it reports now.
    pub fn set_ui_visible(&self, state: u32, visible: bool) -> Result<(), CameraError> {
        let (wparam, lparam) =
            pack_broadcast(IRSDK_BROADCAST_CAM_SET_STATE, with_ui_visible(state, visible), 0, 0);
        send_broadcast(wparam, lparam)
    }
}

#[cfg(target_os = "windows")]
fn send_broadcast(wparam: usize, lparam: isize) -> Result<(), CameraError> {
    use windows::core::s;
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        RegisterWindowMessageA, SendNotifyMessageA, HWND_BROADCAST,
    };

    let msg_id = unsafe { RegisterWindowMessageA(s!("IRSDK_BROADCASTMSG")) };
    if msg_id == 0 {
        return Err(CameraError::Send("RegisterWindowMessage failed".into()));
    }
    unsafe { SendNotifyMessageA(HWND_BROADCAST, msg_id, WPARAM(wparam), LPARAM(lparam)) }
        .map_err(|e| CameraError::Send(e.to_string()))
}

#[cfg(not(target_os = "windows"))]
fn send_broadcast(_wparam: usize, _lparam: isize) -> Result<(), CameraError> {
    Err(CameraError::Unsupported)
}

impl std::error::Error for CameraError {}

#[cfg(test)]
mod tests {
    use super::*;

    /// Expected values follow pyirsdk's `_pad_car_num`.
    #[test]
    fn pad_car_number_matches_pyirsdk() {
        let cases = [
            ("1", 1),
            ("7", 7),
            ("42", 42),
            ("999", 999),
            ("0", 0),
            ("00", 1000 * (1 + 1)),      // one significant zero + one leading zero
            ("07", 7 + 1000 * (1 + 1)),  // 2007
            ("007", 7 + 1000 * (1 + 2)), // 3007
            ("042", 42 + 1000 * (2 + 1)), // 3042
        ];
        for (input, expected) in cases {
            assert_eq!(pad_car_number(input), Some(expected), "{input}");
        }
    }

    #[test]
    fn pad_car_number_rejects_invalid() {
        for input in ["", "1234", "1a", "-1", " 1"] {
            assert_eq!(pad_car_number(input), None, "{input:?}");
        }
    }

    #[test]
    fn follow_targets_are_negative_positions() {
        assert_eq!(focus_mode(CameraTarget::Exciting), 0xFFFF);
        assert_eq!(focus_mode(CameraTarget::Incident), 0xFFFD);
        let (w, l) = pack_broadcast(IRSDK_BROADCAST_CAM_SWITCH_POS, 0xFFFD, 9, 0);
        assert_eq!((w, l), (0xFFFD_0000, 9));
    }

    #[test]
    fn ui_bit_changes_alone() {
        assert_eq!(with_ui_visible(0x0005, false), 0x000D);
        assert_eq!(with_ui_visible(0x000D, true), 0x0005);
        assert_eq!(with_ui_visible(0x000D, false), 0x000D);
    }

    #[test]
    fn broadcast_packing_matches_sdk_makelong() {
        let (w, l) = pack_broadcast(IRSDK_BROADCAST_CAM_SWITCH_NUM, 3007, 9, 2);
        assert_eq!(w, 1 | (3007 << 16));
        assert_eq!(l, 9 | (2 << 16));
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn non_windows_reports_unsupported() {
        assert!(!CAMERA_SUPPORTED);
        assert_eq!(
            CameraController.switch_camera("7", 9, 0),
            Err(CameraError::Unsupported)
        );
    }
}

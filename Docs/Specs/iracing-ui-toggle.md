# iRacing UI toggle

**Status:** Implemented (2026-12) and accepted after testing.

A button in the Stream Overview's camera panel shows whether iRacing's on-screen interface (timing tower, top bar, replay controls) is visible on the racing PC, and hides or shows it.

## Approaches

- **Extend camera control (chosen).** The SDK's `CamCameraState` has a `UIHidden` bit, set with the `CamSetState` broadcast. It reuses the camera channels, presence, opt-in and refuse-while-driving.
- A channel of its own: needs a new rule in every client's Redis ACL, for no gain.

## Design

- Presence carries `uiVisible`, read from `CamCameraState`; absent while iRacing is not connected, and from older clients.
- `camera:command` gains the actions `show_ui` and `hide_ui`, which carry no car. The client changes only the `UIHidden` bit. Naming the wanted state makes a double press harmless.
- The button is lit when the UI is showing, unlit when hidden, and disabled when the client cannot take a command or does not report the state. It follows what iRacing reports, so it is up to about 2 s behind.
- Not part of shots or Back.

Unproven until tried on Windows: that iRacing honours the bit on the spectator screen.

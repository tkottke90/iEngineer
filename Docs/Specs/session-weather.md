# Session weather

## Problem

The session bar showed `Air 0°C · 0% · wind 0.0 m/s · Clear` in every session. The client publishes the weather, but the server never decoded it, and `session.weather` kept the zeros it was created with.

## Approaches

1. **Decode the four values from the live stream (picked).** Server only: no client release, no wire change.
2. Move them to the 15 Hz session stream. Suits slow data better, but moves fields between streams: a client change and a breaking contract change.

## Design

- `toLiveFrame` decodes `AirTemp`, `RelativeHumidity`, `WindVel` and `Skies`.
- The field client's frames set `session.weather`. A frame without air temperature, humidity and wind keeps the last reading. An unknown sky code is left blank.
- `session.weather` is null until a reading arrives, so the bar shows nothing rather than a made-up value.
- The simulator sends the four values.

Out of scope: track temperature and wetness.

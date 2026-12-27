# @nelyohealth/mobile

Empty Expo mobile shell workspace for P02-ISS-013 foundation runtime.

## Public API

- Exports `mobileApplicationBoundary` and shell descriptors for P02-ISS-013 topology/runtime validation.
- Provides minimal Expo shell runtime entry and synthetic-only shell surface.
- Contains no native feature parity claim, push integration, auth, clinical, payment, provider matching, or production behavior.

Native modules and device permissions remain out of scope in this package.

## Native local care rehearsal (next-priority pass)

The standalone development-only route selected by
`EXPO_PUBLIC_NELYO_NATIVE_REHEARSAL=1` uses the existing patient API and
requires `EXPO_PUBLIC_NELYO_NATIVE_API_ORIGIN` to be an explicit local
HTTP loopback origin (iOS simulator: 127.0.0.1; Android emulator: 10.0.2.2).
Only fictional addresses ending in `.invalid` are accepted. The session
is held in memory and sign-out requests server revocation. No secure
production token store, native permission, actual device configuration,
push, payment or media is activated. Public or LAN API origins are refused.
The prior 67-screen fictional preview remains available under its original
switch.

Build the mobile workspace with the pinned monorepo toolchain. The care
runner's optional `NELYO_TEST_NATIVE_REHEARSAL=1` creates a separate synthetic
patient and slot, then exercises the compiled native API client through
the real local API after the responsive web care checks. This verifies
network contract and server behavior, NOT an actual iOS or Android device.
Physical-device Expo Go testing requires an authorized compatible device
and secure private connectivity to a synthetic backend. Do not expose the
development backend publicly or enter real patient credentials.

# Architecture and engineering boundaries

## Runtime shape

The application is a static Vite site. The browser owns rendering, input, simulation and UI state; no backend or secret values are required.

- `src/main.ts`: application shell, Flight Plan / Airports / Systems drawers, HUD, keyboard/gamepad input, Web Audio and speech-synthesis ATC cues.
- `src/scene.ts`: Three.js scene, procedural aircraft/cockpit, displays, camera modes, raycast-interactive controls, local terrain mesh/tiles, airport beacons and atmospheric effects.
- `src/simulation.ts`: deterministic 120 Hz local-frame rigid-body model with body-axis translational velocity, angular rates, gravity resolution, provisional aerodynamic forces/moments, engine spool, flap/gear/spoiler effects, basic AP/A-THR assistance, IAS/TAS, stall/overspeed flags and simplified runway contact/touchdown gates.
- `src/simulation.test.ts`: Vitest regression tests for fixed-step frame-rate independence, engine/thrust behaviour, parking-brake hold, reset behaviour, input clamping and airspeed outputs.
- `src/airports.ts`: CSV parsing, airport/runway models, searchable worldwide airport directory, fallback airport list, great-circle distance and bearing helpers.
- `src/style.css`: responsive glass-panel flight-deck interface and control styling.

## Data pipeline

OurAirports airport and runway CSV data is fetched directly in the browser on demand. A built-in airport subset remains available while it loads or if the remote service fails. Airport selection is worldwide; visible airport markers are limited to the currently loaded local map area.

The map uses the standard OpenStreetMap raster tile URL and retains visible contributor attribution. Elevation comes from AWS-hosted Terrarium RGB tiles and is decoded as metres by:

```
elevationM = R * 256 + G + B / 256 - 32768
```

The renderer builds a local terrain grid and re-streams a 3×3 tile window as the aircraft crosses tile boundaries. It is a local Web Mercator approximation, not a full curved-Earth geospatial engine. OSM's public raster tile service is best-effort and has strict caching, attribution, referrer and no-bulk-prefetch rules; a production deployment with many users should use a compliant commercial/hosted tile provider or self-hosted service.

## Flight model boundary

The current branch integrates at a fixed 120 Hz using an accumulator, with a bounded 250 ms maximum frame delta to prevent unbounded catch-up after tab suspension. Aircraft translational velocity is stored in body forward/right/down axes; attitude uses heading/pitch/bank; angular rates and rigid-body coupling are integrated using diagonal inertia approximations. Gravity is transformed from the local NED world frame into body axes. Approximate aerodynamic lift, drag and side force are resolved in body axes, with provisional control-surface moment coefficients. IAS is derived from TAS and the exponential density approximation.

Ground handling is a deliberately simplified runway contact constraint with rolling resistance, brakes, a rotation gate and touchdown/crash gates. It is not a wheel-by-wheel landing-gear or runway friction simulation. Engine spool and fuel flow are provisional game parameters. The aerodynamic coefficients, inertia values and performance limits are placeholders for engineering iteration, not values measured from an A320.

It is **not** an Airbus-validated six-degree-of-freedom model, Airbus fly-by-wire control law, certified engine deck, mass-and-balance model, certified flight computer, FMS, navigation/performance database or landing-performance tool. Autopilot and auto-thrust are simplified assistance modes. Do not use the simulation for flight training or real operations.

Regression tests are in `src/simulation.test.ts`. Run them with `npm run test:run`; they cover deterministic stepping across render frame rates, engine/thrust behaviour, parking-brake hold, airport reset, input bounds and airspeed reporting. They do not constitute aerodynamic validation.

## Cockpit and presentation

The virtual cockpit is a procedural approximation. It includes display surfaces and interactive-looking FCU, MCDU, overhead, thrust, gear, flap and sidestick elements. Screen graphics are synthetic. Controls wired into the game alter the simplified simulator state; other physical-looking switches are visual or informational placeholders, not complete aircraft system implementations.

Three.js provides physically-based materials, procedural noise-derived material maps, environment lighting, fog, shadows, aircraft exhaust/smoke particles and a planar runway reflection. ACES tone mapping is used for final output. This does not implement production-grade volumetric scattering, temporal motion blur, physically validated subsurface scattering or a full HDRI asset pipeline.

## Audio / ATC

Engine audio is synthesized with Web Audio oscillators and filtered noise; ATC calls use event-driven browser speech synthesis and a local message log. These are not recorded A320 sounds, live controllers, real frequencies or live network ATC services.

## Build and CI

```bash
npm install --global npm@11.19.1
npm install
npm audit --audit-level=moderate
npm run typecheck
npm run test:run
npm run build
npm run preview
```

Vite emits static assets to `dist/`. GitHub Actions installs pinned npm 11.19.1, runs a dependency audit, strict type checking, Vitest regression tests and the production build on feature-branch pushes and pull requests to `main`. It contains no hosting or deployment action.

## Known follow-on engineering work

- Validate all TypeScript and Three.js API usage against the installed package versions and run a browser smoke suite on WebGL 2 desktop and mobile devices.
- Add unit/integration tests for flight-model stability, energy conservation, stall recovery, takeoff/landing envelopes and deterministic frame-step behaviour.
- Replace placeholder cockpit elements with an instrument-by-instrument systems model validated against licensed/approved references; add hydraulic, electrical, pneumatic, fuel, pressurisation, fire, anti-ice, APU, engine start, ECAM and failure logic.
- Replace the local point-mass model with a validated 6-DoF rigid-body model with aero tables, trim, control surface dynamics, engine maps, gear/brakes, wind/turbulence and ground effect.
- Add navigational procedures, navaids, airways, charts, performance calculations, weather, traffic and proper ATC only using licensed/maintained authoritative data.
- Improve terrain tile caching, retries, LOD, airport surfaces/buildings, curved-Earth coordinates and rebase/large-world handling.
- Profile memory/GPU use and move CSV parsing, terrain decoding and display updates off the main thread where useful.

This repository is a simulator foundation, not an airline-grade or certified A320 simulator.
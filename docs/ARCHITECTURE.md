# Architecture and engineering boundaries

## Runtime shape

The application is a static Vite site. The browser owns rendering, input, simulation and UI state; no backend or secret values are required.

- `src/main.ts`: application shell, Flight Plan / Airports / Systems drawers, HUD, keyboard/gamepad input, Web Audio and speech-synthesis ATC cues.
- `src/scene.ts`: Three.js scene, procedural aircraft/cockpit, displays, airport buildings/ground facilities, instanced vegetation, camera modes, local terrain mesh/tiles, airport beacons and atmospheric effects.
- `src/airport-data.worker.ts`: worker-side downloads and parsing for worldwide airport and runway CSV datasets.
- `src/simulation.ts`: deterministic 120 Hz local-frame rigid-body model with body-axis translational velocity, angular rates, gravity resolution, provisional aerodynamic forces/moments, engine spool, flap/gear/spoiler effects, basic AP/A-THR assistance, IAS/TAS, stall/overspeed flags and simplified runway contact/touchdown gates.
- `src/simulation.test.ts`: Vitest regression tests for fixed-step frame-rate independence, engine/thrust behaviour, parking-brake hold, takeoff rotation, reset behaviour, input clamping and airspeed outputs.
- `src/airports.test.ts`: airport code/name lookup, bounded search results and CSV quoting regression tests.
- `src/airports.ts`: CSV parsing, airport/runway models, searchable worldwide airport directory, fallback airport list, great-circle distance and bearing helpers.
- `src/style.css`: responsive glass-panel flight-deck interface and control styling.

## Data pipeline

OurAirports airport and runway CSV data is fetched on demand inside `src/airport-data.worker.ts`, so CSV parsing and record conversion do not block the render/simulation thread. The main thread receives the parsed airport/runway records and builds lowercase lookup indexes once. The airport datalist is deliberately bounded rather than creating one DOM option per worldwide airport. A built-in airport subset remains available while data loads or if the remote service fails. Visible airport markers are limited to the local tile window and capped to keep scene object counts bounded.

The map uses the standard OpenStreetMap raster tile URL and retains visible contributor attribution. Elevation comes from AWS-hosted Terrarium RGB tiles and is decoded as metres by:

```
elevationM = R * 256 + G + B / 256 - 32768
```

The renderer requests map and elevation tiles at zoom 13 and builds a 3×3 airport-scale terrain window. Each tile is created immediately with deterministic procedural relief and vertex colours; OSM map imagery and Terrarium elevations then replace their respective fallback layers independently. Missing imagery does not erase relief, and missing elevation does not prevent a map-textured tile. Tile groups are keyed and retained while in-window; tiles leaving the window have their geometries, materials and textures explicitly disposed. Requests that complete after their tile is removed are ignored and returned textures disposed. The local coordinate system is a Web Mercator approximation, not a full curved-Earth geospatial engine. OSM's public raster tile service is best-effort and has strict caching, attribution, referrer and no-bulk-prefetch rules; a production deployment with many users should use a compliant commercial/hosted tile provider or self-hosted service.

## Flight model boundary

The current branch integrates at a fixed 120 Hz using an accumulator, with a bounded 250 ms maximum frame delta to prevent unbounded catch-up after tab suspension. Aircraft translational velocity is stored in body forward/right/down axes; attitude uses heading/pitch/bank; angular rates and rigid-body coupling are integrated using diagonal inertia approximations. Gravity is transformed from the local NED world frame into body axes. Approximate aerodynamic lift, drag and side force are resolved in body axes, with provisional control-surface moment coefficients. IAS is derived from TAS and the exponential density approximation.

The pitch axis uses a provisional speed-/flap-dependent 1-g angle-of-attack trim target with a stick offset and pitch-rate damping; it is a stability aid, not an Airbus flight-control law. A bounded ground-effect term augments lift close to the runway, and the runway rotation/contact state transition avoids testing touchdown on the same step as lift-off. Ground handling now uses five independent simplified wheel contacts (nose plus four main wheels), contact-point velocity including body angular rates, steerable nose-wheel input, per-wheel angular speed and brake torque, longitudinal slip ratio, lateral slip angle, rolling resistance, normal-load weighting and a combined-slip friction circle. The aircraft-origin runway datum is 2.9 m above runway level so the visual wheel bottoms align with the ground rather than starting below it; initial airport elevation and runway heading are applied again after runway data loads. The wheel model remains a provisional game approximation: it does not yet include validated tyre relaxation, runway surface variation, anti-skid control, full landing-gear kinematics, strut compression or detailed touchdown transients. Engine spool and fuel flow are provisional game parameters. The aerodynamic coefficients, trim target, inertia values and performance limits are placeholders for engineering iteration, not values measured from an A320.

It is **not** an Airbus-validated six-degree-of-freedom model, Airbus fly-by-wire control law, certified engine deck, mass-and-balance model, certified flight computer, FMS, navigation/performance database or landing-performance tool. Autopilot and auto-thrust are simplified assistance modes. Do not use the simulation for flight training or real operations.

Regression tests are in `src/simulation.test.ts` and `src/airports.test.ts`. Run them with `npm run test:run`; they cover deterministic stepping across render frame rates, engine/thrust behaviour, parking-brake hold, takeoff rotation, airport reset, input bounds, IAS/TAS reporting, airport search/indexing and CSV quoting. They do not constitute aerodynamic or visual validation.

## Cockpit and presentation

The virtual cockpit is a procedural approximation. The cockpit eye point is positioned in aircraft-local coordinates immediately aft of the windscreen; windshield framing uses narrow mullions rather than opaque pane-sized frame blocks, and immersive cockpit mode hides the external HUD cards and panels. The exterior uses a rounded multi-station radome with a spherical cap and a fictional navy/cyan fuselage livery. It includes display surfaces and interactive-looking FCU, MCDU, overhead, thrust, gear, flap and sidestick elements. Screen graphics are synthetic. Controls wired into the game alter the simplified simulator state; other physical-looking switches are visual or informational placeholders, not complete aircraft system implementations.

Three.js provides physically based aircraft materials, environment lighting, distance fog, optional reduced-cost shadows, and exhaust particles. The airport scene builds a generic terminal, ATC tower, hangars, rescue station, apron, taxiway, stand markings, service vehicles and instanced vegetation using shared procedural geometry/materials. These are scenery props and are not exact airport terminal buildings or surveyed airport geometry. Rendering costs are bounded by a capped pixel ratio, disabled antialiasing/shadows on lower-power devices, cockpit canvas updates at 5 Hz, exhaust particles hidden at idle and refreshed at 12.5 Hz, a removed planar reflection pass, and tile-resource disposal. This still needs visual QA and GPU profiling on actual target devices; it does not implement production-grade volumetric scattering, temporal motion blur, physically validated subsurface scattering or a full HDRI asset pipeline.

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

- Run a browser smoke suite and visual review on WebGL 2 desktop and mobile devices; profile actual frame time, GPU memory and tile-network behaviour.
- Extend flight-model regression coverage to trim stability, energy trends, stall recovery, coordinated turns, crosswind, turbulence, and approach/landing envelopes; validate the five-wheel tyre model against measured data.
- Replace placeholder cockpit elements with an instrument-by-instrument systems model validated against licensed/approved references; add hydraulic, electrical, pneumatic, fuel, pressurisation, fire, anti-ice, APU, engine start, ECAM and failure logic.
- Replace provisional aerodynamic and tyre coefficients with validated data; add tyre relaxation, anti-skid, runway surface variation, strut compression and detailed landing-gear kinematics.
- Add navigational procedures, navaids, airways, charts, performance calculations, weather, traffic and proper ATC only using licensed/maintained authoritative data.
- Add network retries/backoff, improved terrain LOD, real airport footprint/elevation data, airport surface geometry, curved-Earth coordinates and world rebasing.
- Move DEM pixel decoding off the main thread and add cancellation/priority scheduling for tile requests when flight speed is high.

This repository is a simulator foundation, not an airline-grade or certified A320 simulator.
# Architecture and engineering boundaries

## Runtime shape

The application is a static Vite site. The browser owns rendering, input, simulation and UI state; no backend or secret values are required.

- `src/main.ts`: application shell, Flight Plan / Airports / Systems drawers, HUD, keyboard/gamepad input, Web Audio and speech-synthesis ATC cues.
- `src/scene.ts`: Three.js scene, procedural aircraft/cockpit, displays, camera modes, raycast-interactive controls, local terrain mesh/tiles, airport beacons and atmospheric effects.
- `src/simulation.ts`: fixed-step, rate-limited point-mass flight model with thrust spool, lift/drag, flap/gear/spoiler drag, attitude response, coordinated-turn approximation, basic autopilot, stall/overspeed flags and touchdown/crash gates.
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

The flight model integrates at frame time with a maximum step of 0.05 seconds. It includes approximate density/pressure, thrust spool, aerodynamic lift and drag, attitude-rate response, simple turn kinematics, fuel consumption and basic ground/landing conditions. It is intentionally a controllable, game-oriented model.

It is **not** a six-degree-of-freedom validated aircraft model, Airbus fly-by-wire control law, engine deck, mass-and-balance model, certified flight computer, FMS, or landing-performance tool. Autopilot and auto-thrust are simplified assistance modes. Do not use the simulation for flight training or real operations.

## Cockpit and presentation

The virtual cockpit is a procedural approximation. It includes display surfaces and interactive-looking FCU, MCDU, overhead, thrust, gear, flap and sidestick elements. Screen graphics are synthetic. Controls wired into the game alter the simplified simulator state; other physical-looking switches are visual or informational placeholders, not complete aircraft system implementations.

Three.js provides physically-based materials, procedural noise-derived material maps, environment lighting, fog, shadows, aircraft exhaust/smoke particles and a planar runway reflection. ACES tone mapping is used for final output. This does not implement production-grade volumetric scattering, temporal motion blur, physically validated subsurface scattering or a full HDRI asset pipeline.

## Audio / ATC

Engine audio is synthesized with Web Audio oscillators and filtered noise; ATC calls use event-driven browser speech synthesis and a local message log. These are not recorded A320 sounds, live controllers, real frequencies or live network ATC services.

## Build and CI

```bash
npm install
npm run typecheck
npm run build
npm run preview
```

Vite emits static assets to `dist/`. GitHub Actions runs dependency installation, type checking and the production build on pull requests to `main`. It contains no hosting or deployment action.

## Known follow-on engineering work

- Validate all TypeScript and Three.js API usage against the installed package versions and run a browser smoke suite on WebGL 2 desktop and mobile devices.
- Add unit/integration tests for flight-model stability, energy conservation, stall recovery, takeoff/landing envelopes and deterministic frame-step behaviour.
- Replace placeholder cockpit elements with an instrument-by-instrument systems model validated against licensed/approved references; add hydraulic, electrical, pneumatic, fuel, pressurisation, fire, anti-ice, APU, engine start, ECAM and failure logic.
- Replace the local point-mass model with a validated 6-DoF rigid-body model with aero tables, trim, control surface dynamics, engine maps, gear/brakes, wind/turbulence and ground effect.
- Add navigational procedures, navaids, airways, charts, performance calculations, weather, traffic and proper ATC only using licensed/maintained authoritative data.
- Improve terrain tile caching, retries, LOD, airport surfaces/buildings, curved-Earth coordinates and rebase/large-world handling.
- Profile memory/GPU use and move CSV parsing, terrain decoding and display updates off the main thread where useful.

This repository is a simulator foundation, not an airline-grade or certified A320 simulator.
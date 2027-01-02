# Architecture and engineering boundaries

## Runtime shape

The application is a static Vite site. The browser owns rendering, input, simulation and UI state; no backend or secret values are required.

- `src/main.ts`: application shell, Flight Plan / Airports / Systems drawers, HUD, keyboard/gamepad input, Web Audio and speech-synthesis ATC cues.
- `src/scene.ts`: Three.js scene, procedural aircraft/cockpit, displays, airport buildings/ground facilities, instanced vegetation, camera modes, local terrain mesh/tiles, airport beacons and atmospheric effects.
- `src/simulation.ts`: deterministic 120 Hz local-frame rigid-body model with body-axis translational velocity, angular rates, gravity resolution, provisional aerodynamic forces/moments, engine spool, flap/gear/spoiler effects, basic AP/A-THR assistance, IAS/TAS, stall/overspeed flags, six independent tyre contacts and a bounded landing-impact gate.
- `src/aircraft-contacts.ts`: canonical six-tyre A320neo tricycle-gear layout, including published wheelbase/track dimensions, tyre radii and nominal load shares.
- `src/landing-gear-sequence.ts`: deterministic hydraulic-style sequencing with pump delay, door-open, leg-travel and door-close phases.
- `src/simulation.test.ts`: Vitest regression tests for fixed-step frame-rate independence, engine/thrust behaviour, parking-brake hold, takeoff rotation, reset behaviour, input clamping and airspeed outputs.
- `src/airports.test.ts`: airport code/name lookup, bounded search results and CSV quoting regression tests.
- `src/airports.ts`: fixed Aurelia airport and runway catalogue, searchable twelve-airport network, great-circle distance and bearing helpers.
- `src/style.css`: responsive glass-panel flight-deck interface and control styling.

## Data pipeline

Aurelia is a self-contained fictional flight region with twelve built-in airports and runway layouts. Airport selection, runway headings, route distances and the procedural world do not depend on external airport, map-tile or elevation services. The world uses one coordinate frame anchored to Aurum International so the same cities, roads, terrain and airport positions persist when the departure airport changes.

Terrain is generated deterministically from 6 km cells using a 64×64 vertex grid. A ridged multifractal height function creates the regional uplands and mountain spine; coast masks, inland lake basins and a winding river create the water network. Flattened airport plateaus match the airport catalogue elevations. The camera's downward screen-corner rays intersect a ground plane to bound the candidate region, and a Three.js view frustum tests each candidate tile box. Tiles outside the current visible footprint are evicted; a capped nearest-visible-cell budget protects performance at high altitude. No map-image UV projection or Mercator raster tile is used.

City tiles create terrain-conforming road ribbons, arterial grids, residential/commercial building instances with emissive night windows, street lamps, roadside foliage and moving traffic. Intercity highway ribbons connect the airport cities. Trees, buildings, street fixtures and cars are instanced per tile; traffic positions are advanced on road lanes each frame. Water meshes are generated from procedural coastline, lake and river masks and animate with the weather-driven wave spectrum.
## Flight model boundary

The current branch integrates at a fixed 120 Hz using an accumulator, with a bounded 250 ms maximum frame delta to prevent unbounded catch-up after tab suspension. Aircraft landing mass is limited to the published 68,400 kg maximum landing-weight figure; the 3.0 g impact ceiling and 4.25 m/s sink-rate limit are simulator assumptions, not certified structural limits. Aircraft translational velocity is stored in body forward/right/down axes; attitude uses heading/pitch/bank; angular rates and rigid-body coupling are integrated using diagonal inertia approximations. Gravity is transformed from the local NED world frame into body axes. Approximate aerodynamic lift, drag and side force are resolved in body axes, with provisional control-surface moment coefficients. IAS is derived from TAS and the exponential density approximation.

The pitch axis uses a provisional speed-/flap-dependent 1-g angle-of-attack trim target with a stick offset and pitch-rate damping; it is a stability aid, not an Airbus flight-control law. A bounded ground-effect term augments lift close to the runway, and the runway rotation/contact state transition avoids testing touchdown on the same step as lift-off. Ground handling now uses five independent simplified wheel contacts (nose plus four main wheels), contact-point velocity including body angular rates, steerable nose-wheel input, per-wheel angular speed and brake torque, longitudinal slip ratio, lateral slip angle, rolling resistance, normal-load weighting and a combined-slip friction circle. The aircraft-origin runway datum is 2.9 m above runway level so the visual wheel bottoms align with the ground rather than starting below it; initial airport elevation and runway heading are applied again after runway data loads. The wheel model remains a provisional game approximation: it does not yet include validated tyre relaxation, runway surface variation, anti-skid control, detailed bogie/drag-brace kinematics or a certified oleo force curve. Visible oleo compression and impact-load recovery use a bounded spring-stroke approximation; touchdown above the configured sink-rate or 3.0 g gear-load envelope is treated as a crash. The main-gear wheelbase and track follow published Airbus dimensions; the gear cycle uses an approximate 6.25-second sequence. Engine spool and fuel flow are provisional game parameters. The aerodynamic coefficients, trim target, inertia values and performance limits are placeholders for engineering iteration, not values measured from an A320.

It is **not** an Airbus-validated six-degree-of-freedom model, Airbus fly-by-wire control law, certified engine deck, mass-and-balance model, certified flight computer, FMS, navigation/performance database or landing-performance tool. Autopilot and auto-thrust are simplified assistance modes. Do not use the simulation for flight training or real operations.

Regression tests are in `src/simulation.test.ts` and `src/airports.test.ts`. Run them with `npm run test:run`; they cover deterministic stepping across render frame rates, engine/thrust behaviour, parking-brake hold, takeoff rotation, airport reset, input bounds, IAS/TAS reporting, airport search/indexing and CSV quoting. They do not constitute aerodynamic or visual validation.

## Cockpit and presentation

The virtual cockpit is a procedural approximation. The cockpit eye point is positioned in aircraft-local coordinates immediately aft of the windscreen; windshield framing uses narrow mullions rather than opaque pane-sized frame blocks, and immersive cockpit mode hides the external HUD cards and panels. The exterior uses a rounded multi-station radome with a spherical cap and a fictional navy/cyan fuselage livery. It includes display surfaces and interactive-looking FCU, MCDU, overhead, thrust, gear, flap and sidestick elements. Screen graphics are synthetic. Controls wired into the game alter the simplified simulator state; other physical-looking switches are visual or informational placeholders, not complete aircraft system implementations.

The exterior uses a neutral unmarked white finish (no airline/operator livery) and physically based aircraft materials with procedural roughness, normal and ambient-occlusion maps; the runway, taxiway, apron and concrete airport structures use generated albedo/roughness/normal maps. Hard-surface detail includes the nacelle intake lips, spinner, pylon and machined bands, plus wing flap-track fairings. The active airport retains its detailed terminal/tower/apron and all other network airports receive their own runway, apron, terminal and beacon. The twelve cities have tile-generated gridded streets, instanced homes and taller commercial blocks with night-emissive window textures, street lamps, and intercity highway ribbons linking neighbouring airport cities. Tile-local instanced cars advance along road lanes and wrap within their road segments. Procedural vegetation populates rural cells and urban green space. Infrastructure, traffic and terrain share global regional coordinates so changing departure airports does not rebuild a differently warped map. Repeated runway centre markings, runway lights, apron stand markings, terminal window bays and vegetation are instanced to reduce draw calls.

The world is the self-contained fictional Aurelia region rather than a remote raster map. Twelve built-in airports are fixed in a coherent coordinate network so flight plans and generated infrastructure share one world space. No OpenStreetMap, OurAirports, Terrarium or remote runway CSV data is required. Terrain uses 64×64 procedural meshes per 6 km world cell, deterministic ridged multifractal elevation, a regional mountain spine, shaped west/east coastlines, inland lakes and a winding river. Each airport has a flattened runway plateau at its catalogue elevation. A camera-ground-footprint calculation intersects the active camera's downward screen rays with the terrain plane, then a Three.js frustum tests candidate cell bounds; only visible cells are created and retained, with a capped nearest-visible-cell budget. The old fixed 3×3 Mercator tile window and raster-texture projection have been removed, avoiding map stretch at screen edges and fixed-window gaps when altitude changes.

The lighting direction is shared between the physical Sky shader and the key directional light. A 15-minute simulated 24-hour cycle updates the sun elevation/azimuth, sky scattering, hemisphere fill, fog, terminal/window emissive response and a periodically rebaked PMREM environment map. ACES filmic tone mapping is retained, but exposure is reduced to 0.82 and bloom now has a high brightness threshold and restrained strength to avoid the previous milky-white washout. PCF soft shadows remain quality-tiered. A 420-second weather cycle blends clear, overcast, rain/storm and snow phases; the readout is displayed in the world status strip. Rain and snow use bounded camera-local particle buffers, while rain also reduces runway/taxiway roughness and increases clearcoat/environment response for wet-surface reflections. This is a synthetic visual cycle, not live meteorology or a thermodynamic weather model. Building window, street-lamp and runway-light emissive intensity follows the day/night cycle; moving cars provide traffic activity in populated tiles.

Clouds and low-level vapour are rendered by an adaptive screen-space ray-march shader (higher step count on capable desktops), with animated noise, coverage and sun-scattering response. God rays use thresholded screen-space light accumulation; floodlight shafts remain translucent-geometry approximations rather than full participating-media volumetrics. Coastal and inland water geometry is generated from procedural coastline, lake and river masks and animated with a multi-frequency directional wave spectrum. Water uses a high-clearcoat physical material and participates in the desktop SSR pass. PMREM sky reflections remain the fallback for off-screen/low-power rendering. Three.js SSRPass ray-marches the current screen image; it is **screen-space reflection**, not hardware-accelerated/full-scene ray tracing, and cannot reflect off-screen objects.

The post stack also includes camera-motion directional blur and a restrained anamorphic lens pass with mild radial distortion, subtle chromatic separation and horizontal bright-source streaks. It is an artistic lens treatment, not a full optical simulation. Lower-power devices use fewer cloud steps, reduced particle/instancing counts, skip SSR and use lower-cost shadows; the pixel ratio remains capped. Cockpit canvases update at 5 Hz, exhaust particles are hidden at idle and refreshed at 12.5 Hz, and streamed tile resources are disposed when outside the local window.

Interactive WebGL visual QA, reference-image review and GPU profiling have not yet been completed on target browsers/devices. CI validates type safety, regression tests and bundling; it cannot prove visual quality, shader appearance or performance on user hardware.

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

## Exterior model and presentation

The exterior airframe uses shape-preserving cubic interpolation between public-dimension station tables. Fuselage lofts are axially sampled; wing and tail lofts use denser span/chord meshes, airfoil upper/lower shells, welded vertices and generated UV/UV2 channels. The generated channels are required for the PBR roughness, normal and ambient-occlusion maps. The flight-deck glazing is a curved patch on the same fuselage surface with separate mullions/rails. The lifting-surface controls are shaped airfoil panels, with hinge offsets positioned from upper-surface profiles. Gear doors are rounded bevelled panels mounted to the local underside; they are decorative animated hatches associated with the six wheel contacts, not a collision-qualified door mechanism.

The two LEAP-1A nacelles use the publicly documented approximately 5.1 m length and 2.7 m maximum diameter, a 78-inch fan-diameter reference, detailed swept fan blades and a swept pylon. The visible exhaust is represented by two world-space translucent vapour plumes and a shader-driven hot-core glow. There is no afterburner effect because a LEAP-1A is a high-bypass turbofan without reheat. A temporal afterimage pass is used only on the high-quality desktop renderer and scales with airspeed; it is not a full vector motion-blur solution.

This remains a procedural visual reconstruction constrained by the A320neo's published envelope (37.57 m length, 11.76 m overall height, 3.95 m fuselage width, 35.80 m wingspan, 12.64 m wheelbase, 7.59 m main-gear track) and Airbus planning drawings. Local airfoil sections, control-surface geometry, interior details, engine internals and door mechanisms are approximations from public references, not OEM CAD or a manufacturing-accurate 1:1 digital twin. Visual review still requires browser/WebGL verification on target devices.


The LEAP-1A fan uses the 18-blade configuration shown in Safran reference imagery. The visible low-pressure fan/compressor/turbine rotor group follows simulator N1, with 100% N1 mapped to 3,856 rpm and a first-order visual inertia lag. A translucent rotor-blur disc is blended in as N1 increases so high rotational speed does not strobe at ordinary monitor refresh rates. This is a visual animation path only; independent N1/N2 engine dynamics are not yet modelled.
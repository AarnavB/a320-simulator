# A320 Flight Deck — Browser Simulator

A browser-based, real-time Airbus A320-inspired simulation prototype built with TypeScript, Three.js and Vite. It combines an interactive 3D aircraft and flight deck, a procedural airport environment with terminal/tower/hangars/taxiways, zoomed-in terrain and map streaming with a procedural landscape fallback, a worldwide aerodrome directory parsed off the main thread, a fixed-step rigid-body flight model with provisional aerodynamics, keyboard/gamepad controls, synthetic engine audio and event-driven ATC voice.

> **Important:** This is an educational entertainment prototype, not an approved flight-training device, certified flight simulator, navigation database, aircraft performance tool or source of operational flight information. The flight model is an educational rigid-body prototype with provisional aerodynamic coefficients, simplified engines and simplified ground handling. It is not calibrated to Airbus data, is not an Airbus flight-control-law implementation and must never be used to plan or conduct real aviation operations.

## Requirements

- Node.js 22.12+ (Node 22.24 was used in CI)
- npm 11.19.1 (the project pins this version to avoid a known npm 10 peer-resolution failure with Vitest)
- A modern desktop browser with WebGL 2 and Web Audio support
- Internet access for the live OurAirports, OpenStreetMap and elevation tile datasets

## Install and run locally

```bash
git clone https://github.com/AarnavB/a320-simulator.git
cd a320-simulator
npm install --global npm@11.19.1
npm install
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`).

## Production build

```bash
npm run typecheck
npm run test:run
npm run build
npm run preview
```

The production site is emitted to `dist/`. It is a static client-side application; no application server or secret environment variables are required.

## Controls

| Input | Action |
| --- | --- |
| W / S | Pitch up / down |
| A / D | Roll left / right |
| Q / E | Rudder left / right |
| Shift / Ctrl | Increase / decrease thrust |
| G | Landing gear toggle |
| F | Cycle flap detents |
| B | Toggle wheel brakes |
| Z | Autopilot 1 toggle |
| C | Cycle external / cockpit / tower camera |
| Space | Pause / resume |

Use the on-screen Flight Plan, Airports and Systems panels for route setup, airport selection and aircraft-system controls. Click the virtual flight-deck controls when the cockpit camera is active. Engine audio and speech synthesis require a user gesture and depend on browser/device support.

## Airframe reference and landing gear

The exterior is a dimension-constrained, parametric A320neo-style model with a neutral white, unmarked finish. Its published envelope is set to 37.57 m length, 3.95 m fuselage width, 35.80 m geometric span and 11.76 m overall height. The landing gear uses six tyres: twin nose tyres and twin tyres on each of the two main legs. Gear-leg stations use Airbus's 12.64 m wheelbase and 7.59 m main-gear track; the reference planning document lists 30x8.8R15 nose tyres and 46x17R20 main tyres, with a 93.9% main-gear weight share for A320neo WV050 (CG 38.87%); higher-mass variants list different shares.

The retractable gear is sequenced rather than snapped to endpoints: a 0.45 s hydraulic start delay, 1.15 s door opening, 3.60 s leg travel and 1.05 s door closure (about 6.25 s per full cycle). These are visual simulation timings, not measured Airbus actuator timings. The phase and extension are integrated at the simulation's fixed 120 Hz and drive the rendered gear and gear-dependent parasite drag together. The ground model distributes load across six tyre contacts, models individual wheel slip/braking and estimates landing impact through a nominal oleo stroke. Configured landing mass is capped at 68,400 kg; a modelled peak gear load above 3.0 g or touchdown sink above 4.25 m/s (about 837 ft/min) triggers a crash.

Reference sources:
- [Airbus A320neo key figures and dimensions](https://www.aircraft.airbus.com/en/aircraft/a320-family/a320neo).
- [Airbus Aircraft Characteristics – Airport and Maintenance Planning](https://www.aircraft.airbus.com/sites/g/files/jlcbta126/files/2024-06/AC_A320_0624.pdf), including the A320neo landing-gear footprint and tyre data.
- The three user-supplied photographs, supplemented by the public A320neo photographic references used in this project.

The mesh is a procedural visual reconstruction constrained by public dimensions and photographs. It is not photogrammetry, Airbus OEM CAD, certified engineering geometry or a literal 1:1 manufacturing-surface copy. Tyre/load limits, oleo response and animation timing are simplified game-simulation values, not structural or operational data.

## Exterior model revision

The exterior paint material uses a low-amplitude normal map, high-value roughness map and restrained clearcoat/metalness so the bare white airframe reads as satin aircraft paint rather than speckled blue plastic.

The exterior is rebuilt from smooth parametric station lofts and denser indexed airfoil shells. Wing leading/trailing edges use shape-preserving cubic station interpolation; the windshield cutout is expanded into a curved multi-pane glazed patch; fin, rudder and horizontal controls use swept airfoil-like sections; flaps, slats, ailerons and spoilers are positioned from the wing's upper-surface profile rather than buried inside the wing. Main-gear and nose-gear bay doors are bevelled access panels aligned to the lower wing/fuselage skins. Nacelles use the published LEAP-1A envelope (about 5.1 m long by 2.7 m diameter) and a 78-inch fan reference, with swept fan blades, stator detail and a shaped pylon. Structural lofts carry generated UV/UV2 channels so the normal, roughness and AO maps are actually sampled.

The front fan uses the 18 broad, swept blades visible in Safran LEAP-1A reference imagery. The visible low-pressure fan/compressor/turbine group follows N1: 100% N1 maps to 3,856 rpm and 100% N2 maps to 16,645 rpm. Fan/LPC/LPT rotate on the N1 shaft; the 10-stage HPC and 2-stage HPT rotate on an independent N2 shaft. Both use first-order rotor inertia. N2 idle is provisionally scheduled at 60% and is not a certified FADEC idle schedule. The exhaust effect is a pair of translucent, thrust- and airspeed-dependent vapour trails with a shader-driven hot-core glow. It deliberately does **not** render an afterburner flame: the LEAP-1A is a high-bypass turbofan without reheat. A restrained temporal afterimage is enabled on the high-quality desktop render path at speed; it is disabled on constrained devices to protect frame time.

The following published values are treated as dimensional constraints; detailed local chord, sweep, section and surface profiles are reconstructed from the Airbus public planning drawings and reference photographs, not from OEM CAD: overall length 37.57 m, overall height 11.76 m, fuselage width 3.95 m, wing span 35.80 m, wheelbase 12.64 m and main-gear track 7.59 m. The model remains a simulator visual reconstruction, not a certified or manufacturing-accurate Airbus digital twin.

## Data and attribution

- Airport and runway records: [OurAirports open-data downloads](https://ourairports.com/data/), released into the public domain by OurAirports. The dataset is community-maintained and is supplied without a guarantee of accuracy or fitness for use.
- Map imagery: [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), requested from the standard OSM raster tile service. Visible attribution is included in the simulator. The public OSM tile service is best-effort; respect its [tile usage policy](https://operations.osmfoundation.org/policies/tiles/), including caching, attribution, referrer and no-bulk-prefetch requirements.
- Elevation: AWS-hosted Tilezen/Mapzen Terrarium terrain tiles. Terrarium RGB pixels are decoded to metres using `(R × 256 + G + B / 256) − 32768`.
- Aircraft visual proportions are A320-family inspired. This repository does not contain Airbus proprietary 3D assets, aircraft manuals or certified system logic.

The worldwide airport and runway CSVs are fetched on demand and parsed in a dedicated Web Worker, keeping large text parsing off the animation thread. A built-in airport selection is available while the public directory loads or if the data service fails. Terrain and OSM map tiles load at zoom 13 around the selected departure airport and re-stream into a 3×3 local tile window as the aircraft moves. Procedural terrain relief and vertex-colour landscape render immediately and remain as a fallback when remote imagery/elevation are unavailable. The airport buildings and ground layout (terminal, tower, hangars, rescue station, apron, taxiway, stands, service vehicles and trees) are procedural approximations, not surveyed airport meshes or imported OSM building footprints. Remote tile services may be unavailable or change coverage, terms or endpoints.

## Rendering and performance

The terrain window uses airport-scale map tiles instead of the former low-detail regional tiles. Terrain relief is shown before external requests finish. Failed map and elevation requests are handled independently, so one missing service does not remove the other layer or the local scenery. Tile groups are retained while they remain in the 3×3 window and their GPU geometry/material/texture resources are disposed when they leave it. Airport CSV parsing runs in a Web Worker, and airport autocomplete only places a small set of suggestions in the DOM. On lower-power devices, antialiasing and dynamic shadows are reduced, pixel ratio is capped, cockpit canvases update at 5 Hz, and exhaust particles are throttled and hidden at idle. The reflective runway render pass was removed in favour of a less expensive physical material.

The scene is still an approximation: OSM standard raster tiles are map imagery, not satellite photography; procedural airport buildings are generic and not true airport layouts. A real browser/device performance and visual QA pass is still required.

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the application modules, simulation assumptions, data flow, rendering pipeline, quality boundaries and deployment settings.

## Deploying to Vercel (manual user action)

No Vercel project, deployment, domain, environment variable, hook, or deployment workflow is configured or modified by this repository work. To deploy later from your own Vercel account:

1. Push/merge the reviewed branch into the GitHub branch you intend to deploy.
2. In Vercel, choose **Add New → Project**, import `AarnavB/a320-simulator`, and select the intended Git branch.
3. Use these project settings:
   - Framework preset: **Vite**
   - Root directory: repository root (`./`)
   - Install command: `npm install` (or `npm ci` after committing a lockfile)
   - Build command: `npm run build`
   - Output directory: `dist`
   - Development command: `npm run dev` (optional)
   - Environment variables: none required for the current prototype
4. Deploy from the Vercel dashboard when you are ready.

Equivalent CLI flow after installing the Vercel CLI and creating/linking the project yourself:

```bash
npm install
npm run build
npx vercel login
npx vercel link
```

**Important first-deployment behaviour:** Vercel sends the first deployment of a new project to **Production**, even when you omit `--prod`. Do not run the first deploy until you have reviewed the project settings and are intentionally ready for an initial production deployment.

```bash
# Only when ready for the first deployment of a new Vercel project:
npx vercel deploy

# After that project already has a production deployment, a normal deploy is a Preview:
npx vercel deploy

# Promote a reviewed release to Production deliberately:
npx vercel deploy --prod
```

You can also connect the GitHub repository in the Vercel dashboard. Once the project has an initial production deployment, pushes/PRs from non-production branches normally create Preview deployments, while the configured production branch updates Production.

## Development status and validation

The feature branch adds Vitest regression tests for fixed-step determinism, thrust/engine behaviour, parking-brake hold, takeoff/rotation, six-wheel contact geometry, A320neo gear wheelbase/track, hydraulic gear sequencing, landing-load limits, airport reset, input clamping, IAS/TAS reporting, airport lookup and CSV parsing. CI runs a dependency audit, strict type checking, those tests and a production bundle. Passing checks do not replace browser QA, graphics profiling or aerodynamic calibration. Terrain/imagery availability, airport-data CORS, WebGL performance, browser audio permissions, runtime controls and flight handling still require testing on target browsers and devices. Operationally accurate A320 systems, procedures, navigation/performance databases, weather, live ATC, traffic separation, failures and certification are explicitly outside the current prototype.


Passenger door outlines now use the Airbus nose-referenced stations (forward passenger: 5.04 m; aft passenger: 29.53 m; overwing exits: 14.43 m and 15.28 m; cargo door references: 8.16 m, 22.69 m and 26.29 m). Passenger doors are tall, narrow rounded rectangles with portholes and handles, while the cargo doors are placed on the right side and the two overwing exits interrupt the passenger-window row. Cargo compartment outlines use Airbus clear-opening dimensions: forward 1.82 × 1.24 m, aft 1.82 × 1.23 m and bulk 0.95 × 0.77 m.
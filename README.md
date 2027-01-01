# A320 Flight Deck — Browser Simulator

A browser-based, real-time Airbus A320-inspired simulation prototype built with TypeScript, Three.js and Vite. It combines an interactive 3D aircraft and flight deck, flight-plan editor, worldwide aerodrome directory, terrain streaming, fixed-step rigid-body flight model with provisional aerodynamics, keyboard controls, synthetic engine audio and event-driven ATC voice.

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

## Data and attribution

- Airport and runway records: [OurAirports open-data downloads](https://ourairports.com/data/), released into the public domain by OurAirports. The dataset is community-maintained and is supplied without a guarantee of accuracy or fitness for use.
- Map imagery: [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), requested from the standard OSM raster tile service. Visible attribution is included in the simulator. The public OSM tile service is best-effort; respect its [tile usage policy](https://operations.osmfoundation.org/policies/tiles/), including caching, attribution, referrer and no-bulk-prefetch requirements.
- Elevation: AWS-hosted Tilezen/Mapzen Terrarium terrain tiles. Terrarium RGB pixels are decoded to metres using `(R × 256 + G + B / 256) − 32768`.
- Aircraft visual proportions are A320-family inspired. This repository does not contain Airbus proprietary 3D assets, aircraft manuals or certified system logic.

The worldwide airport and runway CSVs are fetched on demand in the browser. The simulator initially displays a built-in fallback airport selection while the public directory loads. Terrain and map tiles load around the selected departure airport and re-stream into a 3×3 local tile window as the aircraft moves; remote services may be unavailable or may change their coverage, terms or endpoints.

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

This is the initial engineering foundation. The latest GitHub Actions run for the current feature-branch head passed `npm install`, `npm run typecheck` and `npm run build` (January 1, 2027). The current flight-dynamics branch adds Vitest regression tests for fixed-step determinism, thrust/engine behaviour, parking-brake hold, airport reset, input clamping and airspeed outputs. CI runs these tests between type-checking and bundling. Passing tests do not replace browser QA or aerodynamic calibration. Terrain/imagery availability, airport-data CORS, WebGL performance, browser audio permissions, runtime controls and flight handling still require testing on target browsers and devices. Operationally accurate A320 systems, procedures, navigation/performance databases, weather, live ATC, traffic separation, failures and certification are explicitly outside the current prototype.

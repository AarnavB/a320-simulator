import "./style.css";
import { AirportRepository, bearingBetween, distanceNm, type Airport } from "./airports";
import { A320Simulation } from "./simulation";
import { A320Scene, type CameraMode } from "./scene";

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
  <div id="loading" class="loading-screen"><div class="loading-mark">A<span>320</span></div><div class="loading-track"><i></i></div><p>INITIALISING FLIGHT DECK</p></div>
  <canvas id="sim-canvas" aria-label="Interactive three-dimensional Airbus A320 flight simulator"></canvas>
  <div class="vignette"></div>
  <header class="topbar">
    <div class="brand glass brand-island">
      <div class="brand-mark">A<span>320</span></div>
      <div class="brand-copy">
        <strong>FLIGHT DECK</strong>
        <small><span id="route-status">AURA → LYRA</span><i>·</i><span id="flight-clock">00:00:00</span></small>
      </div>
    </div>
    <div class="top-actions glass nav-island">
      <span class="sim-state" id="sim-state"><i></i> PRE-FLIGHT</span>
      <button class="top-button" data-open="flight"><span>↗</span> Flight plan</button>
      <button class="top-button" data-open="airports"><span>◎</span> Airports</button>
      <button class="top-button" data-camera="cockpit">Cockpit</button>
      <button class="top-button icon-button" id="sound-toggle" title="Toggle audio" aria-label="Toggle audio">♫</button>
    </div>
  </header>

  <section class="hud-left glass flight-island" aria-label="Primary flight data">
    <div class="hud-title"><span>FLIGHT DATA</span><span class="live-badge"><i class="live-dot"></i> LIVE</span></div>
    <div class="primary-readout">
      <div class="hud-big"><span id="hud-speed">000</span><small>KT</small></div>
      <div class="hud-label">INDICATED AIRSPEED</div>
    </div>
    <div class="hud-grid">
      <div><span>ALTITUDE</span><strong id="hud-altitude">00000</strong><small>FT</small></div>
      <div><span>HEADING</span><strong id="hud-heading">000</strong><small>°</small></div>
      <div><span>VERTICAL SPEED</span><strong id="hud-vs">+000</strong><small>FPM</small></div>
      <div><span>RADIO ALT</span><strong id="hud-radio">0000</strong><small>FT</small></div>
    </div>
    <div class="attitude-strip"><span id="hud-bank">BANK 0.0°</span><span id="hud-pitch">PITCH 0.0°</span><span id="hud-g">1.0 G</span></div>
  </section>

  <section class="hud-right glass systems-island" aria-label="Aircraft systems">
    <div class="hud-title"><span>AIRCRAFT SYSTEMS</span><span class="system-indicator"></span></div>
    <div class="system-row"><span>ENGINES</span><strong id="hud-engines" class="status-off">OFFLINE</strong></div>
    <div class="system-row"><span>ENGINE N1</span><strong id="hud-n1">0 / 0%</strong></div>
    <div class="system-row"><span>ENGINE N2</span><strong id="hud-n2">0 / 0%</strong></div>
    <div class="system-row"><span>FUEL ON BOARD</span><strong id="hud-fuel">11,800 KG</strong></div>
    <div class="system-row"><span>FLAPS / SLATS</span><strong id="hud-flaps">1</strong></div>
    <div class="system-row"><span>LANDING GEAR</span><strong id="hud-gear">DOWN</strong></div>
    <div class="system-row"><span>AUTOPILOT</span><strong id="hud-ap">OFF</strong></div>
    <div class="system-row"><span>ANGLE OF ATTACK</span><strong id="hud-alpha">0.0°</strong></div>
    <div class="system-row"><span>SIDESLIP</span><strong id="hud-beta">0.0°</strong></div>
    <div class="warning-line" id="warning-line">ALL SYSTEMS STANDBY</div>
  </section>

  <nav class="quickbar glass quick-island" aria-label="Simulator tools">
    <button data-open="flight"><b>↗</b><small>FLIGHT PLAN</small></button>
    <button data-open="airports"><b>◎</b><small>AIRPORTS</small></button>
    <button data-open="systems"><b>⌘</b><small>SYSTEMS</small></button>
    <button data-camera="chase"><b>◈</b><small>EXTERNAL</small></button>
    <button data-camera="tower"><b>⌑</b><small>TOWER</small></button>
    <button id="pause-button"><b>Ⅱ</b><small>PAUSE</small></button>
  </nav>

  <aside class="drawer glass" id="drawer">
    <div class="drawer-head">
      <div><div class="eyebrow" id="drawer-eyebrow">FLIGHT MANAGEMENT</div><h2 id="drawer-title">Flight plan</h2></div>
      <button class="close-button" id="drawer-close" aria-label="Close panel">×</button>
    </div>
    <div id="flight-content" class="drawer-content">
      <div class="section-caption">ROUTE SETUP <span>01 / FMS</span></div>
      <div class="field-grid">
        <label>DEPARTURE ICAO<input id="dep-input" list="airport-options" value="AURA" autocomplete="off"></label>
        <label>DESTINATION ICAO<input id="dest-input" list="airport-options" value="LYRA" autocomplete="off"></label>
        <label>DEPARTURE RUNWAY<input id="runway-input" list="runway-options" placeholder="AUTO"></label>
        <label>CRUISE LEVEL (FL)<input id="cruise-input" type="number" min="50" max="390" step="10" value="350"></label>
        <label>CALLSIGN<input id="callsign-input" maxlength="8" value="AIB320"></label>
        <label>CI / COST INDEX<input id="ci-input" type="number" min="0" max="99" value="25"></label>
      </div>
      <datalist id="airport-options"></datalist><datalist id="runway-options"></datalist>
      <div class="field-row">
        <label>ADD ENROUTE FIX (ICAO / IATA)<input id="waypoint-input" list="airport-options" placeholder="e.g. VAAH"></label>
        <button class="small-action" id="add-waypoint">ADD FIX +</button>
      </div>
      <div class="route-card">
        <div class="route-card-head"><span>ACTIVE ROUTE</span><span id="route-distance">— NM</span></div>
        <div id="route-list" class="route-list"></div>
        <div class="route-stats"><div><span>EST. TIME</span><strong id="route-time">—</strong></div><div><span>CRUISE ALT</span><strong id="route-level">FL350</strong></div><div><span>ROUTE TYPE</span><strong>DIRECT / FIXES</strong></div></div>
      </div>
      <button class="primary-action" id="load-plan">LOAD FLIGHT PLAN <span>→</span></button>
      <p class="micro-note">Planning data is for simulation use. Runway availability, procedures, weather, NOTAMs and clearances are not verified for real-world operations.</p>
    </div>
    <div id="airports-content" class="drawer-content hidden">
      <div class="section-caption">AURELIA AIRPORT NETWORK <span id="airport-count">LOADING</span></div>
      <input id="airport-search" class="search-input" placeholder="Search ICAO, IATA, airport or city…" autocomplete="off">
      <div class="airport-filter"><button class="filter-chip active" data-filter="all">ALL TYPES</button><button class="filter-chip" data-filter="large_airport">LARGE</button><button class="filter-chip" data-filter="medium_airport">MEDIUM</button><button class="filter-chip" data-filter="small_airport">SMALL</button></div>
      <div id="airport-results" class="airport-results"></div>
      <div class="micro-note" id="airport-source">A custom procedural region with twelve selectable airports, regional highways, terrain and cities.</div>
    </div>
    <div id="systems-content" class="drawer-content hidden">
      <div class="section-caption">FLIGHT DECK CONTROLS <span>02 / ECAM</span></div>
      <div class="system-controls">
        <button id="engine-start" class="system-tile"><b>ENG START</b><small>START / STOP ENGINES</small><em id="engine-start-status">OFF</em></button>
        <button id="apu-button" class="system-tile"><b>APU MASTER</b><small>AUXILIARY POWER</small><em id="apu-status">OFF</em></button>
        <button id="ap-button" class="system-tile"><b>AUTO PILOT 1</b><small>HEADING / ALT HOLD</small><em id="ap-status">OFF</em></button>
        <button id="athr-button" class="system-tile"><b>A/THR</b><small>AUTO THRUST</small><em id="athr-status">OFF</em></button>
        <button id="gear-button" class="system-tile"><b>LANDING GEAR</b><small>UP / DOWN</small><em id="gear-status">DOWN</em></button>
        <button id="antiice-button" class="system-tile"><b>WING ANTI-ICE</b><small>ANTI-ICE SYSTEM</small><em id="antiice-status">OFF</em></button>
        <button id="beacon-button" class="system-tile"><b>BEACON</b><small>ANTI-COLLISION LIGHTS</small><em id="beacon-status">OFF</em></button>
        <button id="lights-button" class="system-tile"><b>LANDING LIGHTS</b><small>EXTERNAL LIGHTING</small><em id="lights-status">OFF</em></button>
      </div>
      <div class="section-caption spaced">FLIGHT CONTROLS <span>KEYBOARD / GAMEPAD</span></div>
      <div class="key-grid">
        <div><kbd>W</kbd><kbd>S</kbd><span>Pitch up / down</span></div>
        <div><kbd>A</kbd><kbd>D</kbd><span>Roll left / right</span></div>
        <div><kbd>Q</kbd><kbd>E</kbd><span>Yaw / rudder</span></div>
        <div><kbd>Shift</kbd><kbd>Ctrl</kbd><span>Increase / decrease thrust</span></div>
        <div><kbd>G</kbd><span>Landing gear toggle</span></div>
        <div><kbd>F</kbd><span>Cycle flap detents</span></div>
        <div><kbd>B</kbd><span>Toggle wheel brakes</span></div>
        <div><kbd>Z</kbd><span>Autopilot toggle</span></div>
        <div><kbd>C</kbd><span>Cycle camera mode</span></div>
        <div><kbd>Space</kbd><span>Pause / resume</span></div>
      </div>
      <div class="micro-note">Controls are rate-command inputs with aerodynamic response, not a certified Airbus flight-control law implementation. Use a joystick for smoother inputs.</div>
    </div>
  </aside>

  <div class="atc-panel glass">
    <div class="atc-head"><span class="live-dot"></span><b>ATC / RADIO</b><span id="atc-frequency">118.700 · TWR</span><button id="atc-clear">CLEAR</button></div>
    <div id="atc-log" class="atc-log"><p><time>SYS</time> Flight deck initialised. Select an airport and load a flight plan.</p></div>
  </div>

  <div class="flight-controls glass">
    <div class="control-heading"><span>THRUST</span><strong id="thrust-value">0%</strong></div>
    <input id="thrust-slider" type="range" min="0" max="100" value="0">
    <div class="control-buttons">
      <button id="flaps-down">FLAPS −</button><strong id="flaps-value">1</strong><button id="flaps-up">FLAPS +</button>
      <button id="spoiler-button">SPOILERS <em id="spoiler-value">ARMED</em></button>
      <button id="brake-button">PARK BRAKE <em id="brake-value">SET</em></button>
    </div>
  </div>

  <div class="bottom-status" aria-hidden="true"><span id="world-status">AURELIA WORLD GENERATING</span><span id="environment-status">SIM 16:36 · DAY / CLEAR</span></div>

  <div id="toast" class="toast"></div>
  <div id="crash-overlay" class="crash-overlay hidden"><div class="crash-card"><span>FLIGHT TERMINATED</span><h1>CRASH DETECTED</h1><p id="crash-reason"></p><button id="restart-flight">RESTART AT DEPARTURE</button></div></div>
  <div id="paused-overlay" class="paused-overlay hidden"><div>SIMULATION PAUSED</div><button id="resume-flight">RESUME</button></div>
`;

const canvas = document.querySelector<HTMLCanvasElement>("#sim-canvas")!;
const world = new A320Scene(canvas);
const airports = new AirportRepository();
let departure = airports.find("AURA")!;
let destination = airports.find("LYRA")!;
let waypoints: Airport[] = [];
let runwayHeading = 0;
let cameraMode: CameraMode = "chase";
let paused = false;
let audioEnabled = true;
let apuOn = false;
let beaconOn = false;
let landingLightsOn = false;
let lastAtc: Record<string, boolean> = {};
let lastFrame = performance.now();
let uiTime = 0;
let toastTimer = 0;
let airportSearchTimer = 0;
let lastAudioUpdate = 0;
let crashPresented = false;
let searchFilter = "all";
let shownAirports: Airport[] = [];
const sim = new A320Simulation({ airportElevationM: departure.elevationFt * 0.3048, runwayHeadingDeg: 0 });
let audio: EngineAudio;
let atc: ATCController;

function $(id: string): HTMLElement { return document.getElementById(id)!; }
function input(id: string): HTMLInputElement { return $(id) as HTMLInputElement; }
function text(id: string, value: string): void {
  const node = $(id);
  if (node.textContent !== value) node.textContent = value;
}
function toast(message: string): void {
  const node = $("toast");
  node.textContent = message;
  node.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => node.classList.remove("show"), 2600);
}
function writeAtc(message: string): void {
  const log = $("atc-log");
  const p = document.createElement("p");
  const time = document.createElement("time");
  time.textContent = "TWR";
  p.append(time, document.createTextNode(message));
  log.append(p);
  while (log.childElementCount > 12) log.firstElementChild?.remove();
  log.scrollTop = log.scrollHeight;
}

function buildRoute(): Airport[] { return [departure, ...waypoints, destination]; }
function routeSummary(): void {
  const route = buildRoute();
  let nm = 0;
  for (let i = 1; i < route.length; i++) nm += distanceNm(route[i - 1], route[i]);
  text("route-distance", `${Math.round(nm).toLocaleString()} NM`);
  text("route-time", `${Math.floor(nm / 430)}h ${Math.round((nm / 430 % 1) * 60)}m`);
  text("route-level", `FL${Number(input("cruise-input").value || 350).toString().padStart(3, "0")}`);
  $("route-list").innerHTML = route.map((airport, i) => `
    <div class="route-stop"><div class="route-node">${i === 0 ? "DEP" : i === route.length - 1 ? "ARR" : String(i).padStart(2, "0")}</div>
      <div><strong>${escapeHtml(airport.ident)} · ${escapeHtml(airport.name)}</strong><small>${escapeHtml(airport.municipality)}, ${escapeHtml(airport.country)}</small></div>
      ${i > 0 && i < route.length - 1 ? `<button class="remove-fix" data-remove-fix="${i - 1}">×</button>` : ""}
    </div>`).join("");
  text("route-status", `${departure.ident} → ${destination.ident}`);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

async function refreshRunways(): Promise<void> {
  await airports.loadRunways(message => toast(message));
  const options = airports.runwaysFor(departure).slice(0, 30);
  $("runway-options").innerHTML = options.map(r => `<option value="${escapeHtml(r.leIdent)}">${escapeHtml(r.leIdent)} / ${escapeHtml(r.heIdent)} · ${Math.round(r.leHeading)}° · ${Math.round(r.lengthFt).toLocaleString()} ft</option>`).join("");
  if (options.length) {
    input("runway-input").value = options[0].leIdent;
    runwayHeading = options[0].leHeading;
  } else {
    input("runway-input").value = "AUTO";
    runwayHeading = bearingBetween(departure, destination);
  }
}

function renderAirportResults(query = ""): void {
  let results = airports.search(query, 140);
  if (searchFilter !== "all") results = results.filter(a => a.type === searchFilter);
  shownAirports = results;
  text("airport-count", `${airports.airports.length.toLocaleString()} AIRPORTS`);
  $("airport-source").textContent = `World: ${airports.source}. All twelve regional airports are selectable as flight-plan waypoints.`;
  $("airport-results").innerHTML = results.map(a => `
    <div class="airport-row">
      <div class="airport-ident"><span>◎</span><strong>${escapeHtml(a.ident)}</strong><small>${escapeHtml(a.iata || a.type.replace("_airport", "").toUpperCase())}</small></div>
      <div class="airport-details"><strong>${escapeHtml(a.name)}</strong><small>${escapeHtml(a.municipality)} · ${escapeHtml(a.country)} · ${Math.round(a.elevationFt)} FT</small></div>
      <div class="airport-actions"><button data-set-dep="${escapeHtml(a.ident)}" title="Set departure">DEP</button><button data-set-dest="${escapeHtml(a.ident)}" title="Set destination">ARR</button></div>
    </div>`).join("") || `<div class="empty-state">No matching airports. Try an ICAO or city name.</div>`;
}

function renderDatalist(query = ""): void {
  // Keep the browser datalist deliberately small. Dumping the full worldwide CSV into
  // a native <datalist> creates tens of thousands of DOM nodes and stalls input/rendering.
  const q = query.trim();
  const suggestions = q
    ? airports.search(q, 40)
    : airports.airports.filter(a => a.type === "large_airport").slice(0, 60);

  $("airport-options").innerHTML = suggestions.map(a =>
    `<option value="${escapeHtml(a.ident)}">${escapeHtml(a.name)} · ${escapeHtml(a.municipality)} ${escapeHtml(a.iata)}</option>`
  ).join("");
}

async function applyFlightPlan(reset = true): Promise<void> {
  const dep = airports.find(input("dep-input").value);
  const dest = airports.find(input("dest-input").value);
  if (!dep || !dest || dep.ident === dest.ident) { toast("Enter two different valid airport identifiers."); return; }
  departure = dep;
  destination = dest;
  const runways = airports.runwaysFor(departure);
  const selected = runways.find(r => r.leIdent.toUpperCase() === input("runway-input").value.trim().toUpperCase() ||
    r.heIdent.toUpperCase() === input("runway-input").value.trim().toUpperCase());
  runwayHeading = selected ? (selected.leIdent.toUpperCase() === input("runway-input").value.trim().toUpperCase() ? selected.leHeading : selected.heHeading) : bearingBetween(departure, destination);
  if (reset) {
    sim.setAirport(departure.elevationFt, runwayHeading);
    sim.state.targetHeadingDeg = runwayHeading;
    sim.state.targetAltitudeFt = Number(input("cruise-input").value || 350) * 100;
    sim.state.targetSpeedKt = 280;
  }
  routeSummary();
  text("route-status", `${departure.ident} → ${destination.ident}`);
  atc.reset();
  atc.say(`${input("callsign-input").value || "AIB320"}, flight plan loaded. Departure ${departure.ident}, destination ${destination.ident}.`);
  text("world-status", "AURELIA WORLD READY · VIEW STREAMING");
  void world.setOrigin(departure, airports.airports, runwayHeading).then(() => {
    text("world-status", "AURELIA WORLD BUILT · TRAFFIC ACTIVE");
  });
  toast(`Flight plan loaded · ${departure.ident} to ${destination.ident}`);
}

function openDrawer(name: "flight" | "airports" | "systems"): void {
  $("drawer").classList.add("open");
  ["flight", "airports", "systems"].forEach(id => $(`${id}-content`).classList.toggle("hidden", id !== name));
  text("drawer-title", name === "flight" ? "Flight plan" : name === "airports" ? "Airport directory" : "Aircraft systems");
  text("drawer-eyebrow", name === "flight" ? "FLIGHT MANAGEMENT" : name === "airports" ? "AURELIA REGION" : "SYSTEMS / ECAM");
  if (name === "airports") renderAirportResults(input("airport-search").value);
}

function toggleState(id: string, active: boolean, labelOn = "ON", labelOff = "OFF"): void {
  text(id, active ? labelOn : labelOff);
  $(id).classList.toggle("active", active);
}

function toggleAP(): void {
  sim.controls.autopilot = !sim.controls.autopilot;
  toggleState("ap-status", sim.controls.autopilot);
  text("hud-ap", sim.controls.autopilot ? "AP1 ENGAGED" : "OFF");
  if (sim.controls.autopilot) {
    sim.setTargetHeading(sim.state.headingDeg);
    sim.setTargetAltitude(sim.altitudeFt);
    toast("Autopilot 1 engaged · current heading and altitude");
  } else toast("Autopilot disconnected");
}
function toggleGear(): void {
  if (sim.state.onGround && sim.controls.gearDown) { toast("Gear cannot be retracted while on ground."); return; }
  sim.controls.gearDown = !sim.controls.gearDown;
  toggleState("gear-status", sim.controls.gearDown, "DOWN", "UP");
  text("hud-gear", sim.controls.gearDown ? "DOWN" : "UP");
}
function toggleEngine(): void {
  apuOn = true;
  sim.controls.engineRunning = !sim.controls.engineRunning;
  // Starting/stopping engines does not move the thrust levers; idle thrust is modelled separately.
  sim.controls.thrust = 0;
  if (sim.controls.engineRunning) {
    sim.controls.brakes = 0.7;
    audio.start();
    atc.say("Ground, engine start complete. Request taxi clearance when ready.");
  } else {
    sim.controls.thrust = 0;
    atc.say("Engines shut down.");
  }
  toggleState("engine-start-status", sim.controls.engineRunning);
  text("hud-engines", sim.controls.engineRunning ? "RUNNING" : "OFFLINE");
  const engineClass = sim.controls.engineRunning ? "status-on" : "status-off";
  if ($("hud-engines").className !== engineClass) $("hud-engines").className = engineClass;
}

function onCockpitAction(action: string): void {
  if (action.startsWith("fcu-")) {
    const key = action.slice(4);
    if (key === "spd") sim.setTargetSpeed(sim.state.targetSpeedKt + 10);
    if (key === "hdg") sim.setTargetHeading(sim.state.targetHeadingDeg + 10);
    if (key === "alt") sim.setTargetAltitude(sim.state.targetAltitudeFt + 1000);
    if (key === "v/s") toggleAP();
    toast(`FCU ${key.toUpperCase()} selected`);
  } else if (action === "thrust") {
    if (!sim.controls.engineRunning) toggleEngine();
    sim.controls.thrust = Math.min(1, sim.controls.thrust + 0.05);
    const thrustSlider = input("thrust-slider");
  if (document.activeElement !== thrustSlider) {
    thrustSlider.value = String(Math.round(sim.controls.thrust * 100));
  }
  } else if (action === "sidestick") {
    toast("Sidestick flight-control input is available from W/A/S/D or your joystick.");
  } else if (action === "gear") {
    toggleGear();
  } else if (action === "parking-brake") {
    sim.controls.brakes = sim.controls.brakes > 0.5 ? 0 : 0.7;
    toggleState("brake-value", sim.controls.brakes > 0.5, "SET", "RELEASED");
  } else if (action === "flaps") {
    sim.controls.flaps = (sim.controls.flaps + 1) % 4;
    text("flaps-value", String(sim.controls.flaps));
  } else if (action === "spoilers") {
    sim.controls.spoilers = sim.controls.spoilers > 0 ? 0 : 1;
  } else if (action === "mcdu-key" || action === "radio-key") {
    toast(action === "mcdu-key" ? "MCDU keypad input selected." : "Radio management panel selected.");
  } else if (action.includes("eng-1") || action.includes("eng-2")) {
    if (!sim.controls.engineRunning) toggleEngine(); else toast("Engine master is already running.");
  } else if (action.includes("apu")) {
    apuOn = !apuOn; toggleState("apu-status", apuOn);
  } else if (action.includes("anti-ice")) {
    sim.controls.antiIce = !sim.controls.antiIce; toggleState("antiice-status", sim.controls.antiIce);
  } else if (action.includes("beacon")) {
    beaconOn = !beaconOn;
    sim.controls.beaconOn = beaconOn;
    toggleState("beacon-status", beaconOn);
  } else if (action.includes("land")) {
    landingLightsOn = !landingLightsOn;
    sim.controls.landingLightsOn = landingLightsOn;
    toggleState("lights-status", landingLightsOn);
  } else if (action.includes("hyd") || action.includes("fuel") || action.includes("pump") || action.includes("bat")) {
    toast(`${action.replace("switch-", "").toUpperCase()} switch selected`);
  }
}

function setCamera(mode: CameraMode): void {
  cameraMode = mode;
  world.setCamera(mode);
  document.body.classList.toggle("camera-cockpit", mode === "cockpit");
  document.querySelectorAll<HTMLElement>("[data-camera]").forEach(b => b.classList.toggle("selected", b.dataset.camera === mode));
  toast(mode === "cockpit" ? "Flight deck camera · immersive HUD" : mode === "tower" ? "Tower camera" : "External chase camera");
}

function handleKeys(event: KeyboardEvent, down: boolean): void {
  if (["INPUT", "TEXTAREA", "SELECT"].includes((event.target as HTMLElement)?.tagName)) return;
  const key = event.key.toLowerCase();
  if (["w","a","s","d","q","e"," ","shift","control"].includes(key)) event.preventDefault();
  if (!down) {
    if (key === "w" || key === "s") sim.controls.pitch = 0;
    if (key === "a" || key === "d") sim.controls.roll = 0;
    if (key === "q" || key === "e") sim.controls.yaw = 0;
    return;
  }
  if (key === "w") sim.controls.pitch = 0.8;
  if (key === "s") sim.controls.pitch = -0.8;
  if (key === "a") sim.controls.roll = -0.8;
  if (key === "d") sim.controls.roll = 0.8;
  if (key === "q") sim.controls.yaw = -0.6;
  if (key === "e") sim.controls.yaw = 0.6;
  if (key === "shift") sim.controls.thrust = Math.min(1, sim.controls.thrust + 0.025);
  if (key === "control") sim.controls.thrust = Math.max(0, sim.controls.thrust - 0.025);
  if (key === "g") toggleGear();
  if (key === "f") {
    sim.controls.flaps = (sim.controls.flaps + 1) % 4;
    text("flaps-value", String(sim.controls.flaps));
  }
  if (key === "b") {
    sim.controls.brakes = sim.controls.brakes > 0.1 ? 0 : 0.8;
    toggleState("brake-value", sim.controls.brakes > 0.1, "SET", "RELEASED");
  }
  if (key === "z") toggleAP();
  if (key === "c") setCamera(cameraMode === "chase" ? "cockpit" : cameraMode === "cockpit" ? "tower" : "chase");
  if (key === " ") setPaused(!paused);
}
window.addEventListener("keydown", e => handleKeys(e, true));
window.addEventListener("keyup", e => handleKeys(e, false));

function setPaused(value: boolean): void {
  if (paused === value) return;
  paused = value;
  $("paused-overlay").classList.toggle("hidden", !paused);
  $("pause-button").classList.toggle("selected", paused);
}
function addWaypoint(): void {
  const waypoint = airports.find(input("waypoint-input").value);
  if (!waypoint) { toast("Waypoint not found in airport directory."); return; }
  if ([departure.ident, destination.ident, ...waypoints.map(w => w.ident)].includes(waypoint.ident)) {
    toast("That fix is already in the route."); return;
  }
  waypoints.push(waypoint);
  input("waypoint-input").value = "";
  routeSummary();
  toast(`${waypoint.ident} added to route`);
}

function updateHud(): void {
  const s = sim.state;
  text("hud-speed", String(Math.round(sim.speedKt)).padStart(3, "0"));
  text("hud-altitude", String(Math.round(sim.altitudeFt)).padStart(5, "0"));
  text("hud-heading", String(Math.round(s.headingDeg)).padStart(3, "0"));
  text("hud-vs", `${sim.verticalSpeedFpm >= 0 ? "+" : ""}${Math.round(sim.verticalSpeedFpm).toString().padStart(4, "0")}`);
  text("hud-radio", String(Math.round(s.radioAltitudeFt)).padStart(4, "0"));
  text("hud-bank", `BANK ${s.bankDeg.toFixed(1)}°`);
  text("hud-pitch", `PITCH ${s.pitchDeg.toFixed(1)}°`);
  text("hud-g", `${s.gLoad.toFixed(1)} G`);
  text("hud-n1", `${Math.round(s.engineN1)} / ${Math.round(s.engineN1)}%`);
  text("hud-n2", `${Math.round(s.engineN2)} / ${Math.round(s.engineN2)}%`);
  text("hud-fuel", `${Math.round(s.fuelKg).toLocaleString()} KG`);
  text("hud-flaps", String(sim.controls.flaps));
  text("hud-gear", s.gearPhase !== "idle"
    ? "TRANSIT"
    : s.gearExtension > 0.99 ? "DOWN" : "UP");
  text("hud-ap", sim.controls.autopilot ? "AP1 ENGAGED" : "OFF");
  text("hud-alpha", `${s.angleOfAttackDeg.toFixed(1)}°`);
  text("hud-beta", `${s.sideslipDeg.toFixed(1)}°`);
  text("thrust-value", `${Math.round(sim.controls.thrust * 100)}%`);
  text("hud-engines", sim.controls.engineRunning ? "RUNNING" : "OFFLINE");
  $("hud-engines").className = sim.controls.engineRunning ? "status-on" : "status-off";
  text("sim-state", s.crash ? "CRASHED" : s.onGround ? sim.speedKt > 1 ? "TAXI / TAKEOFF" : "PARKED" : "AIRBORNE");
  const simState = $("sim-state");
  if (simState.classList.contains("airborne") === s.onGround) simState.classList.toggle("airborne", !s.onGround);
  let warning = "ALL SYSTEMS NOMINAL";
  if (s.stalled) warning = "STALL · INCREASE AOA / CHECK SPEED";
  else if (s.overspeed) warning = "OVERSPEED · REDUCE THRUST";
  else if (!sim.controls.gearDown && s.radioAltitudeFt < 2500) warning = "GEAR UP · CHECK LANDING CONFIG";
  else if (s.radioAltitudeFt < 500 && !s.onGround) warning = "LOW ALTITUDE";
  text("warning-line", warning);
  const warningLine = $("warning-line");
  const warningActive = warning !== "ALL SYSTEMS NOMINAL";
  if (warningLine.classList.contains("warning") !== warningActive) warningLine.classList.toggle("warning", warningActive);
  const total = Math.floor(s.flightTime);
  text("flight-clock", `${String(Math.floor(total / 3600)).padStart(2,"0")}:${String(Math.floor(total / 60) % 60).padStart(2,"0")}:${String(total % 60).padStart(2,"0")}`);
  input("thrust-slider").value = String(Math.round(sim.controls.thrust * 100));
  $("spoiler-value").textContent = sim.controls.spoilers > 0 ? "DEPLOYED" : "ARMED";
}

function updateATC(): void {
  const s = sim.state;
  if (s.onGround && sim.speedKt > 10 && !lastAtc.taxi) {
    lastAtc.taxi = true; atc.say(`${input("callsign-input").value}, taxi approved. Hold short of the departure runway.`);
  }
  if (!s.onGround && sim.speedKt > 85 && !lastAtc.takeoff) {
    lastAtc.takeoff = true; atc.say(`${input("callsign-input").value}, airborne. Contact departure on one two four decimal five.`);
  }
  if (!s.onGround && sim.altitudeFt > 10000 && !lastAtc.climb) {
    lastAtc.climb = true; atc.say(`${input("callsign-input").value}, climb and maintain flight level ${input("cruise-input").value || "350"}.`);
  }
  if (!s.onGround && s.radioAltitudeFt < 2500 && s.verticalSpeedMps < -1.2 && !lastAtc.approach) {
    lastAtc.approach = true; atc.say(`${input("callsign-input").value}, approach phase. Check landing configuration and runway alignment.`);
  }
  if (s.onGround && sim.speedKt < 55 && lastAtc.takeoff && !lastAtc.landed) {
    lastAtc.landed = true; atc.say(`${input("callsign-input").value}, runway vacated. Contact ground when clear.`);
  }
}


function pollGamepad(): void {
  const pad = navigator.getGamepads?.()[0];
  if (!pad) return;
  const axis = (index: number) => Math.max(-1, Math.min(1, pad.axes[index] ?? 0));
  const deadzone = (value: number) => Math.abs(value) < 0.08 ? 0 : value;
  sim.controls.roll = deadzone(axis(0));
  sim.controls.pitch = -deadzone(axis(1));
  sim.controls.yaw = deadzone(axis(2));
  const trigger = pad.buttons[7]?.value ?? 0;
  if (trigger > 0.04) sim.controls.thrust = trigger;
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min((now - lastFrame) / 1000, 0.05);
  lastFrame = now;
  if (!paused && !sim.state.crash) {
    pollGamepad();
    sim.step(dt);
    updateATC();
  }
  if (now - lastAudioUpdate >= 100) {
    audio?.update(sim.state.engineN1);
    lastAudioUpdate = now;
  }
  world.update(sim.state, dt, sim.controls);
  uiTime += dt;
  if (uiTime > 0.1) { updateHud(); uiTime = 0; }
  if (sim.state.crash && !crashPresented) {
    crashPresented = true;
    $("crash-overlay").classList.remove("hidden");
    text("crash-reason", sim.state.crashReason);
  } else if (!sim.state.crash && crashPresented) {
    crashPresented = false;
    $("crash-overlay").classList.add("hidden");
  }
}

function bindUI(): void {
  document.querySelectorAll<HTMLElement>("[data-open]").forEach(button => button.addEventListener("click", () =>
    openDrawer(button.dataset.open as "flight" | "airports" | "systems")));
  document.querySelectorAll<HTMLElement>("[data-camera]").forEach(button => button.addEventListener("click", () =>
    setCamera(button.dataset.camera as CameraMode)));
  $("drawer-close").addEventListener("click", () => $("drawer").classList.remove("open"));
  $("add-waypoint").addEventListener("click", addWaypoint);
  input("waypoint-input").addEventListener("keydown", e => { if (e.key === "Enter") addWaypoint(); });
  $("load-plan").addEventListener("click", () => void applyFlightPlan(true));
  $("airport-search").addEventListener("input", () => {
    window.clearTimeout(airportSearchTimer);
    airportSearchTimer = window.setTimeout(() => {
      renderAirportResults(input("airport-search").value);
    }, 75);
  });
  $("airport-results").addEventListener("click", event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-set-dep], [data-set-dest]");
    if (!button) return;
    if (button.dataset.setDep) {
      const airport = airports.find(button.dataset.setDep);
      if (!airport) return;
      departure = airport;
      input("dep-input").value = airport.ident;
      void refreshRunways().then(routeSummary);
      toast(`${airport.ident} selected as departure`);
    } else if (button.dataset.setDest) {
      const airport = airports.find(button.dataset.setDest);
      if (!airport) return;
      destination = airport;
      input("dest-input").value = airport.ident;
      routeSummary();
      toast(`${airport.ident} selected as destination`);
    }
  });
  $("route-list").addEventListener("click", event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-remove-fix]");
    if (!button) return;
    const index = Number(button.dataset.removeFix);
    if (Number.isInteger(index) && index >= 0 && index < waypoints.length) {
      waypoints.splice(index, 1);
      routeSummary();
    }
  });
  ["dep-input", "dest-input", "waypoint-input"].forEach(id => {
    input(id).addEventListener("input", () => renderDatalist(input(id).value));
  });
  document.querySelectorAll<HTMLElement>("[data-filter]").forEach(button => button.addEventListener("click", () => {
    searchFilter = button.dataset.filter || "all";
    document.querySelectorAll(".filter-chip").forEach(b => b.classList.toggle("active", b === button));
    renderAirportResults(input("airport-search").value);
  }));
  $("thrust-slider").addEventListener("input", () => {
    sim.controls.thrust = Number(input("thrust-slider").value) / 100;
    if (sim.controls.thrust > 0.05 && !sim.controls.engineRunning) toast("Start engines before applying thrust.");
  });
  $("flaps-down").addEventListener("click", () => { sim.controls.flaps = Math.max(0, sim.controls.flaps - 1); text("flaps-value", String(sim.controls.flaps)); });
  $("flaps-up").addEventListener("click", () => { sim.controls.flaps = Math.min(3, sim.controls.flaps + 1); text("flaps-value", String(sim.controls.flaps)); });
  $("spoiler-button").addEventListener("click", () => { sim.controls.spoilers = sim.controls.spoilers > 0 ? 0 : 1; });
  $("brake-button").addEventListener("click", () => {
    sim.controls.brakes = sim.controls.brakes > 0.1 ? 0 : 0.7;
    toggleState("brake-value", sim.controls.brakes > 0.1, "SET", "RELEASED");
  });
  $("engine-start").addEventListener("click", toggleEngine);
  $("apu-button").addEventListener("click", () => { apuOn = !apuOn; toggleState("apu-status", apuOn); });
  $("ap-button").addEventListener("click", toggleAP);
  $("athr-button").addEventListener("click", () => { sim.controls.autothrust = !sim.controls.autothrust; toggleState("athr-status", sim.controls.autothrust); });
  $("gear-button").addEventListener("click", toggleGear);
  $("antiice-button").addEventListener("click", () => { sim.controls.antiIce = !sim.controls.antiIce; toggleState("antiice-status", sim.controls.antiIce); });
  $("beacon-button").addEventListener("click", () => {
    beaconOn = !beaconOn;
    sim.controls.beaconOn = beaconOn;
    toggleState("beacon-status", beaconOn);
  });
  $("lights-button").addEventListener("click", () => {
    landingLightsOn = !landingLightsOn;
    sim.controls.landingLightsOn = landingLightsOn;
    toggleState("lights-status", landingLightsOn);
  });
  $("pause-button").addEventListener("click", () => setPaused(!paused));
  $("resume-flight").addEventListener("click", () => setPaused(false));
  $("restart-flight").addEventListener("click", () => {
    crashPresented = false;
    $("crash-overlay").classList.add("hidden");
    lastAtc = {};
    void applyFlightPlan(true);
  });
  $("atc-clear").addEventListener("click", () => $("atc-log").innerHTML = "");
  $("sound-toggle").addEventListener("click", () => {
    audioEnabled = !audioEnabled;
    audio.setEnabled(audioEnabled);
    text("sound-toggle", audioEnabled ? "♫" : "♪");
  });
  input("dep-input").addEventListener("change", async () => {
    const a = airports.find(input("dep-input").value);
    if (a) { departure = a; await refreshRunways(); routeSummary(); }
  });
  input("dest-input").addEventListener("change", () => {
    const a = airports.find(input("dest-input").value);
    if (a) { destination = a; routeSummary(); }
  });
  input("runway-input").addEventListener("change", () => {
    const r = airports.runwaysFor(departure).find(r => r.leIdent === input("runway-input").value || r.heIdent === input("runway-input").value);
    if (r) runwayHeading = r.leIdent === input("runway-input").value ? r.leHeading : r.heHeading;
  });
  world.onCockpitAction(onCockpitAction);
}

class EngineAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private low?: OscillatorNode;
  private high?: OscillatorNode;
  private noise?: AudioBufferSourceNode;
  private enabled = true;
  start(): void {
    if (!this.enabled) return;
    if (!this.context) {
      const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.context = new AudioContextClass();
      this.master = this.context.createGain();
      this.master.gain.value = 0.035;
      this.master.connect(this.context.destination);
      this.low = this.context.createOscillator();
      this.high = this.context.createOscillator();
      this.low.type = "sawtooth"; this.high.type = "triangle";
      this.low.frequency.value = 58; this.high.frequency.value = 117;
      this.low.connect(this.master); this.high.connect(this.master);
      this.low.start(); this.high.start();
      const buffer = this.context.createBuffer(1, this.context.sampleRate * 2, this.context.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.08;
      this.noise = this.context.createBufferSource();
      this.noise.buffer = buffer; this.noise.loop = true;
      const filter = this.context.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 420;
      this.noise.connect(filter); filter.connect(this.master); this.noise.start();
    }
    void this.context.resume();
  }
  update(n1: number): void {
    if (!this.context || !this.low || !this.high || !this.master) return;
    const ratio = Math.max(0.12, n1 / 100);
    this.low.frequency.setTargetAtTime(42 + ratio * 78, this.context.currentTime, 0.2);
    this.high.frequency.setTargetAtTime(88 + ratio * 155, this.context.currentTime, 0.2);
    this.master.gain.setTargetAtTime(this.enabled ? 0.012 + ratio * 0.045 : 0, this.context.currentTime, 0.25);
  }
  setEnabled(value: boolean): void { this.enabled = value; if (!value && this.master && this.context) this.master.gain.setTargetAtTime(0, this.context.currentTime, 0.1); }
}

class ATCController {
  private lastSpeech = 0;
  constructor(private readonly log: (message: string) => void) {}
  say(message: string): void {
    this.log(message);
    if (!audioEnabled || !("speechSynthesis" in window)) return;
    const now = Date.now();
    if (now - this.lastSpeech < 1800) return;
    this.lastSpeech = now;
    const utterance = new SpeechSynthesisUtterance(message);
    utterance.rate = 0.92;
    utterance.pitch = 0.82;
    utterance.volume = 0.65;
    const voices = speechSynthesis.getVoices();
    const voice = voices.find(v => /en-GB|en-IN|en-US/i.test(v.lang));
    if (voice) utterance.voice = voice;
    speechSynthesis.speak(utterance);
  }
  reset(): void { this.lastSpeech = 0; }
}

function boot(): void {
  audio = new EngineAudio();
  atc = new ATCController(writeAtc);
  bindUI();
  routeSummary();
  toggleState("engine-start-status", false);
  void world.setOrigin(departure, airports.airports, runwayHeading);
  atc.say("Flight deck powered. Parking brake set. Release it with B or the PARK BRAKE control before taxi. Start the engines when ready.");
  requestAnimationFrame(frame);
  void airports.load(message => {
    toast(message);
    renderDatalist();
    renderAirportResults(input("airport-search").value);
    routeSummary();
    if (!airports.find(departure.ident)) {
      departure = airports.find("AURA") ?? airports.airports[0];
      input("dep-input").value = departure.ident;
    }
  }).then(() => {
    renderDatalist();
    renderAirportResults(input("airport-search").value);
    void refreshRunways().then(() => {
      // Re-align the initial aircraft state with the selected runway once the
      // runway database has supplied its real heading and airport elevation.
      sim.setAirport(departure.elevationFt, runwayHeading);
      sim.state.targetHeadingDeg = runwayHeading;
      void world.setOrigin(departure, airports.airports, runwayHeading);
      routeSummary();
    });
    text("world-status", "AURELIA NETWORK READY · WORLD STREAMING");
  });
  world.renderer.domElement.addEventListener("webglcontextlost", (e: Event) => {
    e.preventDefault();
    toast("Graphics context lost. Reload the page to restore the simulator.");
  });
  const loading = $("loading");
  loading.classList.add("fade-out");
  window.setTimeout(() => loading.remove(), 700);
}
boot();

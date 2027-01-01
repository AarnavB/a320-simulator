export interface FlightControls {
  pitch: number;
  roll: number;
  yaw: number;
  thrust: number;
  brakes: number;
  flaps: number;
  spoilers: number;
  gearDown: boolean;
  autopilot: boolean;
  autothrust: boolean;
  engineRunning: boolean;
  antiIce: boolean;
}

export interface FlightState {
  east: number;
  north: number;
  altitudeM: number;
  speedMps: number;
  verticalSpeedMps: number;
  headingDeg: number;
  pitchDeg: number;
  bankDeg: number;
  yawRateDeg: number;
  fuelKg: number;
  engineN1: number;
  onGround: boolean;
  stalled: boolean;
  overspeed: boolean;
  crash: boolean;
  crashReason: string;
  flightTime: number;
  gLoad: number;
  targetAltitudeFt: number;
  targetHeadingDeg: number;
  targetSpeedKt: number;
  radioAltitudeFt: number;
}

export interface SimConfig {
  airportElevationM: number;
  runwayHeadingDeg: number;
  massKg: number;
  wingAreaM2: number;
  maxThrustN: number;
}

export const DEFAULT_CONFIG: SimConfig = {
  airportElevationM: 0,
  runwayHeadingDeg: 0,
  massKg: 64500,
  wingAreaM2: 122.6,
  maxThrustN: 240000
};

const G = 9.80665;
const KNOTS_PER_MPS = 1.943844;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const wrap360 = (v: number) => ((v % 360) + 360) % 360;
const angleError = (target: number, current: number) => ((target - current + 540) % 360) - 180;

export class A320Simulation {
  readonly controls: FlightControls = {
    pitch: 0, roll: 0, yaw: 0, thrust: 0, brakes: 0.7, flaps: 1,
    spoilers: 0, gearDown: true, autopilot: false, autothrust: false,
    engineRunning: false, antiIce: false
  };

  readonly state: FlightState = {
    east: 0, north: 0, altitudeM: 0, speedMps: 0, verticalSpeedMps: 0,
    headingDeg: 0, pitchDeg: 0, bankDeg: 0, yawRateDeg: 0, fuelKg: 11800,
    engineN1: 0, onGround: true, stalled: false, overspeed: false, crash: false,
    crashReason: "", flightTime: 0, gLoad: 1, targetAltitudeFt: 12000,
    targetHeadingDeg: 0, targetSpeedKt: 250, radioAltitudeFt: 0
  };

  config: SimConfig;
  private previousAltitudeM = 0;
  private lowSpeedGroundSeconds = 0;

  constructor(config: Partial<SimConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.state.altitudeM = this.config.airportElevationM + 1.2;
    this.state.headingDeg = wrap360(this.config.runwayHeadingDeg);
    this.state.targetHeadingDeg = this.state.headingDeg;
    this.state.targetAltitudeFt = Math.max(1000, this.config.airportElevationM * 3.28084 + 5000);
    this.state.onGround = true;
    this.previousAltitudeM = this.state.altitudeM;
  }

  setAirport(elevationFt: number, runwayHeadingDeg: number): void {
    this.config.airportElevationM = elevationFt * 0.3048;
    this.config.runwayHeadingDeg = wrap360(runwayHeadingDeg);
    this.state.east = 0;
    this.state.north = 0;
    this.state.altitudeM = this.config.airportElevationM + 1.2;
    this.state.speedMps = 0;
    this.state.verticalSpeedMps = 0;
    this.state.headingDeg = this.config.runwayHeadingDeg;
    this.state.pitchDeg = 0;
    this.state.bankDeg = 0;
    this.state.yawRateDeg = 0;
    this.state.engineN1 = 0;
    this.state.gLoad = 1;
    this.state.flightTime = 0;
    this.state.fuelKg = 11800;
    this.state.crash = false;
    this.state.crashReason = "";
    this.state.onGround = true;
    this.controls.thrust = 0;
    this.controls.brakes = 0.7;
    this.controls.gearDown = true;
    this.controls.flaps = 1;
    this.controls.engineRunning = false;
    this.controls.autopilot = false;
    this.controls.autothrust = false;
    this.state.targetHeadingDeg = this.state.headingDeg;
    this.state.targetAltitudeFt = this.config.airportElevationM * 3.28084 + 12000;
    this.previousAltitudeM = this.state.altitudeM;
  }

  setTargetHeading(deg: number): void { this.state.targetHeadingDeg = wrap360(deg); }
  setTargetAltitude(ft: number): void { this.state.targetAltitudeFt = clamp(ft, 0, 39000); }
  setTargetSpeed(kt: number): void { this.state.targetSpeedKt = clamp(kt, 100, 350); }

  step(rawDt: number): void {
    if (this.state.crash) return;
    const dt = clamp(rawDt, 0, 0.05);
    if (dt <= 0) return;

    const s = this.state;
    const c = this.controls;
    const speed = Math.max(0, s.speedMps);
    const altitudeAgl = s.altitudeM - this.config.airportElevationM;
    const densityRatio = clamp(Math.exp(-Math.max(0, s.altitudeM) / 8500), 0.12, 1.08);
    const rho = 1.225 * densityRatio;
    const q = 0.5 * rho * speed * speed;
    const speedKt = speed * KNOTS_PER_MPS;

    if (c.autopilot && !s.onGround) {
      const headingErr = angleError(s.targetHeadingDeg, s.headingDeg);
      c.roll = clamp(headingErr * 0.045, -0.55, 0.55);
      const altErrM = s.targetAltitudeFt * 0.3048 - s.altitudeM;
      c.pitch = clamp(altErrM * 0.00016 - s.verticalSpeedMps * 0.055, -0.25, 0.25);
      if (c.autothrust) c.thrust = clamp((s.targetSpeedKt - speedKt) * 0.012 + 0.48, 0.18, 1);
    }

    const engineTarget = c.engineRunning && s.fuelKg > 20 ? (c.thrust * 100) : 0;
    s.engineN1 += (engineTarget - s.engineN1) * (1 - Math.exp(-dt / (engineTarget > s.engineN1 ? 3.5 : 2.2)));
    const thrustN = c.engineRunning ? this.config.maxThrustN * (s.engineN1 / 100) * densityRatio * clamp(1 - speed / 950, 0.5, 1) : 0;

    const pitchTarget = c.pitch * 14;
    const rollTarget = c.roll * 40;
    const pitchRate = (pitchTarget - s.pitchDeg) * 3.2 - s.verticalSpeedMps * 0.025;
    const rollRate = (rollTarget - s.bankDeg) * 3.0;
    s.pitchDeg = clamp(s.pitchDeg + pitchRate * dt, -18, 25);
    s.bankDeg = clamp(s.bankDeg + rollRate * dt, -67, 67);

    const pitchRad = s.pitchDeg * Math.PI / 180;
    const bankRad = s.bankDeg * Math.PI / 180;
    const flightPath = Math.atan2(s.verticalSpeedMps, Math.max(speed, 8));
    const alpha = pitchRad - flightPath;
    const flapLift = c.flaps === 0 ? 0 : c.flaps === 1 ? 0.38 : c.flaps === 2 ? 0.68 : 0.92;
    const alphaDeg = alpha * 180 / Math.PI;
    let cl = 0.22 + alpha * 5.15 + flapLift;
    s.stalled = alphaDeg > (c.flaps > 0 ? 16 : 14) || (speedKt < 115 && !s.onGround);
    if (s.stalled) cl = Math.min(cl, 0.55);
    cl = clamp(cl, -0.45, 1.85);
    const liftN = q * this.config.wingAreaM2 * cl;
    const cd = 0.025 + 0.046 * cl * cl + c.spoilers * 0.16 + (c.gearDown ? 0.012 : 0) + (c.flaps * 0.008);
    const dragN = q * this.config.wingAreaM2 * cd;
    const liftVertical = liftN * Math.cos(bankRad);
    const weightN = this.config.massKg * G;

    const forwardAcceleration = (thrustN * Math.cos(pitchRad) - dragN) / this.config.massKg - G * Math.sin(flightPath);
    const verticalAcceleration = (liftVertical + thrustN * Math.sin(pitchRad) - weightN) / this.config.massKg;
    s.speedMps = clamp(speed + forwardAcceleration * dt, 0, 270);
    s.verticalSpeedMps = clamp(s.verticalSpeedMps + verticalAcceleration * dt, -75, 75);

    if (!s.onGround) {
      const coordinatedTurnRate = speed > 15 ? (G * Math.tan(bankRad) / speed) * 180 / Math.PI : 0;
      s.yawRateDeg = coordinatedTurnRate + c.yaw * 5;
      s.headingDeg = wrap360(s.headingDeg + s.yawRateDeg * dt);
    } else {
      s.yawRateDeg = c.yaw * clamp(speed / 8, 0, 1) * 14;
      s.headingDeg = wrap360(s.headingDeg + s.yawRateDeg * dt);
    }

    const heading = s.headingDeg * Math.PI / 180;
    const groundSpeed = s.speedMps * Math.cos(flightPath);
    s.east += Math.sin(heading) * groundSpeed * dt;
    s.north += Math.cos(heading) * groundSpeed * dt;
    s.altitudeM += s.verticalSpeedMps * dt;
    s.gLoad = clamp(liftN / Math.max(weightN, 1), -1, 4);
    s.fuelKg = Math.max(0, s.fuelKg - (c.engineRunning ? 0.30 + (s.engineN1 / 100) * 1.6 : 0) * dt);
    s.flightTime += dt;
    s.radioAltitudeFt = Math.max(0, altitudeAgl * 3.28084);
    s.overspeed = speedKt > 350;

    if (altitudeAgl < 1.5 && !(!s.onGround && s.verticalSpeedMps > 0)) {
      if (!s.onGround && (s.verticalSpeedMps < -4.8 || !c.gearDown || Math.abs(s.bankDeg) > 12 || Math.abs(s.pitchDeg) > 12)) {
        this.crash("Hard landing / unsafe landing configuration");
        return;
      }
      const rotationAchieved = s.onGround && speedKt > 130 && verticalAcceleration > 0.2 && s.pitchDeg > 4;
      if (rotationAchieved) {
        s.onGround = false;
        this.lowSpeedGroundSeconds = 0;
      } else {
        s.onGround = true;
        s.altitudeM = this.config.airportElevationM + 1.2;
        s.verticalSpeedMps = 0;
        s.bankDeg *= Math.max(0, 1 - dt * 4);
        if (c.brakes > 0.05) s.speedMps = Math.max(0, s.speedMps - c.brakes * 5.2 * dt);
        if (s.speedMps < 0.8) {
          this.lowSpeedGroundSeconds += dt;
          if (this.lowSpeedGroundSeconds > 2) { s.speedMps = 0; }
        } else this.lowSpeedGroundSeconds = 0;
        if (!c.engineRunning) s.engineN1 = Math.max(0, s.engineN1 - 30 * dt);
      }
    } else {
      s.onGround = false;
      this.lowSpeedGroundSeconds = 0;
    }

    if (altitudeAgl > 1.2 && s.altitudeM < this.config.airportElevationM + 1.2) {
      s.altitudeM = this.config.airportElevationM + 1.2;
    }
    if (s.fuelKg <= 0 && s.engineN1 < 5) this.crash("Fuel exhaustion");
    this.previousAltitudeM = s.altitudeM;
  }

  private crash(reason: string): void {
    this.state.crash = true;
    this.state.crashReason = reason;
    this.controls.thrust = 0;
    this.controls.autopilot = false;
  }

  get speedKt(): number { return this.state.speedMps * KNOTS_PER_MPS; }
  get altitudeFt(): number { return this.state.altitudeM * 3.28084; }
  get verticalSpeedFpm(): number { return this.state.verticalSpeedMps * 196.8504; }
}
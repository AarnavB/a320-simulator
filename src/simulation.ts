import {
  A320_GROUND_DATUM_M,
  A320_MAIN_GEAR_TRACK_M,
  A320_WHEELBASE_M,
  A320_WHEEL_CONTACTS
} from "./aircraft-contacts";
import {
  advanceLandingGearMotion,
  createLandingGearMotionState,
  type LandingGearMotionState,
  type LandingGearPhase
} from "./landing-gear-sequence";

/**
 * Deterministic local-frame rigid-body flight model.
 *
 * Coordinate convention:
 * - World: local NED (north, east, down); altitude is positive up.
 * - Body: forward, right, down (FRD).
 * - Euler angles: heading clockwise from north, pitch nose-up, bank right-wing-down.
 *
 * Aerodynamic coefficients and limits are provisional game-simulation values. They are
 * not derived from Airbus proprietary data and are not suitable for training/operations.
 */

export interface FlightControls {
  /** Normalised pilot pitch-axis input, -1..1. */
  pitch: number;
  /** Normalised pilot roll-axis input, -1..1. */
  roll: number;
  /** Normalised pilot yaw-axis input, -1..1. */
  yaw: number;
  /** Normalised thrust lever command, 0..1. */
  thrust: number;
  /** Normalised wheel-brake command, 0..1. */
  brakes: number;
  /** Discrete game-model flap detent, 0..3. */
  flaps: number;
  /** Normalised spoiler deployment, 0..1. */
  spoilers: number;
  gearDown: boolean;
  autopilot: boolean;
  autothrust: boolean;
  engineRunning: boolean;
  antiIce: boolean;
  beaconOn: boolean;
  landingLightsOn: boolean;
}

export interface FlightState {
  east: number;
  north: number;
  altitudeM: number;
  /** True airspeed, metres per second. */
  speedMps: number;
  verticalSpeedMps: number;
  headingDeg: number;
  pitchDeg: number;
  bankDeg: number;
  yawRateDeg: number;
  fuelKg: number;
  engineN1: number;
  /** High-pressure spool speed in percent N2; idle schedule is approximate. */
  engineN2: number;
  onGround: boolean;
  stalled: boolean;
  overspeed: boolean;
  crash: boolean;
  crashReason: string;
  flightTime: number;
  /** Approximate normal load factor in g. */
  gLoad: number;
  targetAltitudeFt: number;
  targetHeadingDeg: number;
  targetSpeedKt: number;
  radioAltitudeFt: number;
  indicatedAirspeedKt: number;
  angleOfAttackDeg: number;
  sideslipDeg: number;
  bodyRollRateDegS: number;
  bodyPitchRateDegS: number;
  bodyYawRateDegS: number;
  /** Maximum absolute longitudinal tyre slip ratio across contacting wheels. */
  wheelSlipRatio: number;
  /** Maximum absolute tyre slip angle across contacting wheels, degrees. */
  wheelSlipAngleDeg: number;
  /** Mean signed wheel angular velocity, radians per second. */
  wheelRotationRateRadS: number;
  /** Visible oleo compression in metres while supported by the runway. */
  gearCompressionM: number;
  /** Estimated instantaneous landing-gear load factor during touchdown recovery. */
  gearLoadG: number;
  /** Last touchdown sink rate in feet per minute. */
  touchdownRateFpm: number;
  /** Animated gear extension: 1 down, 0 retracted. */
  gearExtension: number;
  /** Landing gear bay door opening: 1 open, 0 closed. */
  gearDoorsOpen: number;
  /** Current actuator sequence state. */
  gearPhase: LandingGearPhase;
}

export interface SimConfig {
  airportElevationM: number;
  runwayHeadingDeg: number;
  massKg: number;
  wingAreaM2: number;
  wingSpanM: number;
  meanAerodynamicChordM: number;
  maxThrustN: number;
  inertiaRollKgM2: number;
  inertiaPitchKgM2: number;
  inertiaYawKgM2: number;
  initialFuelKg: number;
}

export const DEFAULT_CONFIG: SimConfig = {
  airportElevationM: 0,
  runwayHeadingDeg: 0,
  massKg: 64500,
  wingAreaM2: 122.6,
  wingSpanM: 34.1,
  meanAerodynamicChordM: 4.2,
  maxThrustN: 240000,
  inertiaRollKgM2: 1_300_000,
  inertiaPitchKgM2: 4_500_000,
  inertiaYawKgM2: 5_500_000,
  initialFuelKg: 11_800
};

export const SIMULATION_FIXED_STEP_SECONDS = 1 / 120;
const MAX_FRAME_DELTA_SECONDS = 0.25;
const MAX_CATCH_UP_STEPS = Math.round(MAX_FRAME_DELTA_SECONDS / SIMULATION_FIXED_STEP_SECONDS);
const G = 9.80665;
const KNOTS_PER_MPS = 1.9438444924406;
const METRES_PER_FOOT = 0.3048;
const RADIANS_PER_DEGREE = Math.PI / 180;
const DEGREES_PER_RADIAN = 180 / Math.PI;
export const MAX_SUPPORTED_LANDING_MASS_KG = 68_400;
export const MAX_GEAR_SUPPORTED_LOAD_G = 3.0;
export const MAX_SAFE_TOUCHDOWN_SINK_MPS = 4.25;
const LANDING_GEAR_EFFECTIVE_STROKE_M = 0.48;
const LANDING_GEAR_IMPACT_RECOVERY_SECONDS = 1.25;

function smoothstep(value: number, min: number, max: number): number {
  const t = clamp((value - min) / (max - min), 0, 1);
  return t * t * (3 - 2 * t);
}
const GRAVITY_AT_SEA_LEVEL = 1.225;
export const GROUND_CLEARANCE_M = A320_GROUND_DATUM_M;

interface BodyVelocity {
  /** Body x: forward. */
  u: number;
  /** Body y: right. */
  v: number;
  /** Body z: down. */
  w: number;
}

interface BodyRates {
  /** Body x roll rate, rad/s. */
  p: number;
  /** Body y pitch rate, rad/s. */
  q: number;
  /** Body z yaw rate, rad/s. */
  r: number;
}

interface NedVelocity {
  north: number;
  east: number;
  down: number;
}

interface AeroResult {
  liftN: number;
  dragN: number;
  sideForceN: number;
  thrustN: number;
  normalForceN: number;
  alphaRad: number;
  betaRad: number;
  dynamicPressurePa: number;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

const wrap360 = (value: number): number => ((value % 360) + 360) % 360;

const angleError = (target: number, current: number): number =>
  ((target - current + 540) % 360) - 180;

const magnitude3 = (x: number, y: number, z: number): number =>
  Math.sqrt(x * x + y * y + z * z);

export interface LandingGearImpactEstimate {
  peakLoadG: number;
  compressionM: number;
  touchdownRateFpm: number;
  overLimit: boolean;
}

/** Simplified vertical-energy estimate for an educational oleo/sink-rate model. */
export function estimateLandingGearImpact(sinkRateMps: number): LandingGearImpactEstimate {
  const sink = Number.isFinite(sinkRateMps) ? Math.max(0, sinkRateMps) : 0;
  const peakLoadG = 1 + (sink * sink) / (2 * G * LANDING_GEAR_EFFECTIVE_STROKE_M);
  return {
    peakLoadG,
    compressionM: clamp(0.10 + (peakLoadG - 1) * 0.11, 0.10, 0.38),
    touchdownRateFpm: sink * 196.8503937008,
    overLimit: sink > MAX_SAFE_TOUCHDOWN_SINK_MPS || peakLoadG > MAX_GEAR_SUPPORTED_LOAD_G
  };
}

function positiveFinite(value: number, fallback: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    if (value === undefined || value === null) return fallback;
    throw new RangeError(`${name} must be a finite positive number`);
  }
  return value;
}

/**
 * Transform body FRD velocity to local NED velocity using heading, pitch and bank.
 * The matrix is the standard 3-2-1 yaw-pitch-roll body-to-NED rotation.
 */
function bodyToNed(
  velocity: BodyVelocity,
  roll: number,
  pitch: number,
  yaw: number
): NedVelocity {
  const sr = Math.sin(roll), cr = Math.cos(roll);
  const sp = Math.sin(pitch), cp = Math.cos(pitch);
  const sy = Math.sin(yaw), cy = Math.cos(yaw);

  return {
    north:
      cp * cy * velocity.u +
      (sr * sp * cy - cr * sy) * velocity.v +
      (cr * sp * cy + sr * sy) * velocity.w,
    east:
      cp * sy * velocity.u +
      (sr * sp * sy + cr * cy) * velocity.v +
      (cr * sp * sy - sr * cy) * velocity.w,
    down:
      -sp * velocity.u +
      sr * cp * velocity.v +
      cr * cp * velocity.w
  };
}

/** Resolve the body-down velocity needed to keep the aircraft on a level runway. */
function constrainGroundVerticalVelocity(
  velocity: BodyVelocity,
  roll: number,
  pitch: number
): void {
  const sr = Math.sin(roll), cr = Math.cos(roll);
  const sp = Math.sin(pitch), cp = Math.cos(pitch);
  const denominator = cr * cp;
  if (Math.abs(denominator) < 0.2) {
    velocity.w = 0;
    return;
  }
  velocity.w = (sp * velocity.u - sr * cp * velocity.v) / denominator;
}

function airDensityAtAltitude(altitudeM: number): number {
  // Exponential standard-atmosphere approximation, clipped to avoid pathological values.
  return GRAVITY_AT_SEA_LEVEL * clamp(Math.exp(-Math.max(-500, altitudeM) / 8500), 0.12, 1.08);
}

export class A320Simulation {
  readonly controls: FlightControls = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    thrust: 0,
    brakes: 0.7,
    flaps: 1,
    spoilers: 0,
    gearDown: true,
    autopilot: false,
    autothrust: false,
    engineRunning: false,
    antiIce: false,
    beaconOn: false,
    landingLightsOn: false
  };

  readonly state: FlightState = {
    east: 0,
    north: 0,
    altitudeM: 0,
    speedMps: 0,
    verticalSpeedMps: 0,
    headingDeg: 0,
    pitchDeg: 0,
    bankDeg: 0,
    yawRateDeg: 0,
    fuelKg: DEFAULT_CONFIG.initialFuelKg,
    engineN1: 0,
    engineN2: 0,
    onGround: true,
    stalled: false,
    overspeed: false,
    crash: false,
    crashReason: "",
    flightTime: 0,
    gLoad: 1,
    targetAltitudeFt: 12000,
    targetHeadingDeg: 0,
    targetSpeedKt: 250,
    radioAltitudeFt: 0,
    indicatedAirspeedKt: 0,
    angleOfAttackDeg: 0,
    sideslipDeg: 0,
    bodyRollRateDegS: 0,
    bodyPitchRateDegS: 0,
    bodyYawRateDegS: 0,
    wheelSlipRatio: 0,
    wheelSlipAngleDeg: 0,
    wheelRotationRateRadS: 0,
    gearCompressionM: 0.10,
    gearLoadG: 1,
    touchdownRateFpm: 0,
    gearExtension: 1,
    gearDoorsOpen: 0,
    gearPhase: "idle"
  };

  readonly config: SimConfig;
  private readonly bodyVelocity: BodyVelocity = { u: 0, v: 0, w: 0 };
  private readonly bodyRates: BodyRates = { p: 0, q: 0, r: 0 };
  /** Five free-rolling wheel speeds: nose plus four main-gear wheels. */
  private readonly wheelAngularSpeeds = [0, 0, 0, 0, 0, 0];
  private gearMotion: LandingGearMotionState = createLandingGearMotionState(true);
  private accumulatorSeconds = 0;
  private groundElevationM = 0;
  private gearImpactRecoverySeconds = 0;
  private gearImpactPeakCompressionM = 0.10;
  private gearImpactPeakLoadG = 1;

  constructor(config: Partial<SimConfig> = {}) {
    this.config = {
      ...DEFAULT_CONFIG,
      ...config,
      massKg: positiveFinite(config.massKg ?? DEFAULT_CONFIG.massKg, DEFAULT_CONFIG.massKg, "massKg"),
      wingAreaM2: positiveFinite(config.wingAreaM2 ?? DEFAULT_CONFIG.wingAreaM2, DEFAULT_CONFIG.wingAreaM2, "wingAreaM2"),
      wingSpanM: positiveFinite(config.wingSpanM ?? DEFAULT_CONFIG.wingSpanM, DEFAULT_CONFIG.wingSpanM, "wingSpanM"),
      meanAerodynamicChordM: positiveFinite(config.meanAerodynamicChordM ?? DEFAULT_CONFIG.meanAerodynamicChordM, DEFAULT_CONFIG.meanAerodynamicChordM, "meanAerodynamicChordM"),
      maxThrustN: positiveFinite(config.maxThrustN ?? DEFAULT_CONFIG.maxThrustN, DEFAULT_CONFIG.maxThrustN, "maxThrustN"),
      inertiaRollKgM2: positiveFinite(config.inertiaRollKgM2 ?? DEFAULT_CONFIG.inertiaRollKgM2, DEFAULT_CONFIG.inertiaRollKgM2, "inertiaRollKgM2"),
      inertiaPitchKgM2: positiveFinite(config.inertiaPitchKgM2 ?? DEFAULT_CONFIG.inertiaPitchKgM2, DEFAULT_CONFIG.inertiaPitchKgM2, "inertiaPitchKgM2"),
      inertiaYawKgM2: positiveFinite(config.inertiaYawKgM2 ?? DEFAULT_CONFIG.inertiaYawKgM2, DEFAULT_CONFIG.inertiaYawKgM2, "inertiaYawKgM2"),
      initialFuelKg: positiveFinite(config.initialFuelKg ?? DEFAULT_CONFIG.initialFuelKg, DEFAULT_CONFIG.initialFuelKg, "initialFuelKg"),
      airportElevationM: Number.isFinite(config.airportElevationM) ? config.airportElevationM! : DEFAULT_CONFIG.airportElevationM,
      runwayHeadingDeg: Number.isFinite(config.runwayHeadingDeg) ? config.runwayHeadingDeg! : DEFAULT_CONFIG.runwayHeadingDeg
    };

    if (this.config.massKg > MAX_SUPPORTED_LANDING_MASS_KG) {
      throw new RangeError(`massKg exceeds the supported landing-mass limit of ${MAX_SUPPORTED_LANDING_MASS_KG} kg`);
    }

    this.resetAtAirport(
      this.config.airportElevationM / METRES_PER_FOOT,
      this.config.runwayHeadingDeg
    );
  }

  /** Reset the full aircraft state, controls, rates and fixed-step accumulator at an airport. */
  setAirport(elevationFt: number, runwayHeadingDeg: number): void {
    const safeElevationFt = Number.isFinite(elevationFt) ? elevationFt : 0;
    const safeHeading = Number.isFinite(runwayHeadingDeg) ? runwayHeadingDeg : 0;
    this.resetAtAirport(safeElevationFt, safeHeading);
  }

  private resetAtAirport(elevationFt: number, runwayHeadingDeg: number): void {
    this.groundElevationM = elevationFt * METRES_PER_FOOT;
    this.config.airportElevationM = this.groundElevationM;
    this.config.runwayHeadingDeg = wrap360(runwayHeadingDeg);

    this.bodyVelocity.u = 0;
    this.bodyVelocity.v = 0;
    this.bodyVelocity.w = 0;
    this.bodyRates.p = 0;
    this.bodyRates.q = 0;
    this.bodyRates.r = 0;
    this.wheelAngularSpeeds.fill(0);
    this.gearMotion = createLandingGearMotionState(true);
    this.accumulatorSeconds = 0;
    this.gearImpactRecoverySeconds = 0;
    this.gearImpactPeakCompressionM = 0.10;
    this.gearImpactPeakLoadG = 1;

    Object.assign(this.state, {
      east: 0,
      north: 0,
      altitudeM: this.groundElevationM + GROUND_CLEARANCE_M,
      speedMps: 0,
      verticalSpeedMps: 0,
      headingDeg: this.config.runwayHeadingDeg,
      pitchDeg: 0,
      bankDeg: 0,
      yawRateDeg: 0,
      fuelKg: this.config.initialFuelKg,
      engineN1: 0,
      engineN2: 0,
      onGround: true,
      stalled: false,
      overspeed: false,
      crash: false,
      crashReason: "",
      flightTime: 0,
      gLoad: 1,
      targetAltitudeFt: this.groundElevationM / METRES_PER_FOOT + 12000,
      targetHeadingDeg: this.config.runwayHeadingDeg,
      targetSpeedKt: 250,
      radioAltitudeFt: 0,
      indicatedAirspeedKt: 0,
      angleOfAttackDeg: 0,
      sideslipDeg: 0,
      bodyRollRateDegS: 0,
      bodyPitchRateDegS: 0,
      bodyYawRateDegS: 0,
      wheelSlipRatio: 0,
      wheelSlipAngleDeg: 0,
      wheelRotationRateRadS: 0,
      gearCompressionM: 0.10,
      gearLoadG: 1,
      touchdownRateFpm: 0,
      gearExtension: 1,
      gearDoorsOpen: 0,
      gearPhase: "idle"
    });

    Object.assign(this.controls, {
      pitch: 0,
      roll: 0,
      yaw: 0,
      thrust: 0,
      brakes: 0.7,
      flaps: 1,
      spoilers: 0,
      gearDown: true,
      autopilot: false,
      autothrust: false,
      engineRunning: false,
      antiIce: false,
      beaconOn: false,
      landingLightsOn: false
    });
  }

  setTargetHeading(deg: number): void {
    if (Number.isFinite(deg)) this.state.targetHeadingDeg = wrap360(deg);
  }

  setTargetAltitude(ft: number): void {
    if (Number.isFinite(ft)) this.state.targetAltitudeFt = clamp(ft, 0, 39000);
  }

  setTargetSpeed(kt: number): void {
    if (Number.isFinite(kt)) this.state.targetSpeedKt = clamp(kt, 100, 350);
  }

  /**
   * Advance the simulation using a fixed 120 Hz integration step. The accumulator makes
   * state evolution independent of the browser's render frame rate. A single long browser
   * pause is capped at 250 ms to prevent an unbounded catch-up spiral.
   */
  step(rawDt: number): void {
    if (this.state.crash || !Number.isFinite(rawDt) || rawDt <= 0) return;

    this.accumulatorSeconds += Math.min(rawDt, MAX_FRAME_DELTA_SECONDS);
    let substeps = 0;

    while (
      this.accumulatorSeconds + 1e-12 >= SIMULATION_FIXED_STEP_SECONDS &&
      substeps < MAX_CATCH_UP_STEPS &&
      !this.state.crash
    ) {
      this.integrateFixedStep(SIMULATION_FIXED_STEP_SECONDS);
      this.accumulatorSeconds -= SIMULATION_FIXED_STEP_SECONDS;
      substeps++;
    }

    if (this.accumulatorSeconds < 1e-12) this.accumulatorSeconds = 0;
  }

  private integrateFixedStep(dt: number): void {
    const s = this.state;
    const c = this.controls;

    c.pitch = clamp(Number.isFinite(c.pitch) ? c.pitch : 0, -1, 1);
    c.roll = clamp(Number.isFinite(c.roll) ? c.roll : 0, -1, 1);
    c.yaw = clamp(Number.isFinite(c.yaw) ? c.yaw : 0, -1, 1);
    c.thrust = clamp(Number.isFinite(c.thrust) ? c.thrust : 0, 0, 1);
    c.brakes = clamp(Number.isFinite(c.brakes) ? c.brakes : 0, 0, 1);
    c.spoilers = clamp(Number.isFinite(c.spoilers) ? c.spoilers : 0, 0, 1);
    c.flaps = Math.round(clamp(Number.isFinite(c.flaps) ? c.flaps : 0, 0, 3));

    // Gear kinematics advance on the same fixed timestep as the flight model.
    // Drag, door and leg state therefore cannot jump ahead of the visible animation.
    this.gearMotion = advanceLandingGearMotion(this.gearMotion, c.gearDown, dt);
    s.gearExtension = this.gearMotion.extension;
    s.gearDoorsOpen = this.gearMotion.doorsOpen;
    s.gearPhase = this.gearMotion.phase;

    if (c.autopilot && !s.onGround) {
      const headingErrorDeg = angleError(s.targetHeadingDeg, s.headingDeg);
      c.roll = clamp(headingErrorDeg * 0.025, -0.65, 0.65);

      const altitudeErrorM = s.targetAltitudeFt * METRES_PER_FOOT - s.altitudeM;
      c.pitch = clamp(altitudeErrorM * 0.00055 - s.verticalSpeedMps * 0.055, -0.35, 0.35);

      if (c.autothrust) {
        c.thrust = clamp(0.48 + (s.targetSpeedKt - s.indicatedAirspeedKt) * 0.008, 0.18, 1);
      }
    }

    const altitudeM = s.altitudeM;
    const rho = airDensityAtAltitude(altitudeM);
    const densityRatio = rho / GRAVITY_AT_SEA_LEVEL;
    const phi = s.bankDeg * RADIANS_PER_DEGREE;
    const theta = s.pitchDeg * RADIANS_PER_DEGREE;
    const psi = s.headingDeg * RADIANS_PER_DEGREE;

    const velocity = this.bodyVelocity;
    const rates = this.bodyRates;
    const airspeed = Math.max(0.1, magnitude3(velocity.u, velocity.v, velocity.w));
    const alpha = Math.atan2(velocity.w, Math.max(0.1, velocity.u));
    const beta = Math.asin(clamp(velocity.v / airspeed, -0.95, 0.95));
    const qbar = 0.5 * rho * airspeed * airspeed;
    const flaps = c.flaps;

    // Engine spool: 20% N1 idle plus the commanded thrust range above idle.
    const targetN1 = c.engineRunning && s.fuelKg > 0 ? 20 + c.thrust * 80 : 0;
    const spoolTimeConstant = targetN1 > s.engineN1 ? 3.2 : 2.0;
    s.engineN1 += (targetN1 - s.engineN1) * (1 - Math.exp(-dt / spoolTimeConstant));
    if (!c.engineRunning && s.engineN1 < 0.05) s.engineN1 = 0;

    // Independent high-pressure spool. The 60% N2 idle schedule is a visual/
    // game approximation, not a published LEAP-1A FADEC idle operating schedule.
    const targetN2 = c.engineRunning && s.fuelKg > 0 ? 60 + c.thrust * 40 : 0;
    const n2SpoolTimeConstant = targetN2 > s.engineN2 ? 1.9 : 1.45;
    s.engineN2 += (targetN2 - s.engineN2) * (1 - Math.exp(-dt / n2SpoolTimeConstant));
    if (!c.engineRunning && s.engineN2 < 0.05) s.engineN2 = 0;

    const throttleAboveIdle = c.engineRunning && s.fuelKg > 0
      ? clamp((s.engineN1 - 20) / 80, 0, 1)
      : 0;
    const ramRecovery = clamp(1 - airspeed / 1050, 0.48, 1);
    const antiIcePenalty = c.antiIce ? 0.97 : 1;
    const thrustN = this.config.maxThrustN * throttleAboveIdle * densityRatio * ramRecovery * antiIcePenalty;

    // Provisional lift/drag curves. Flaps increase lift and drag; spoilers reduce lift.
    const flapLiftIncrement = [0, 0.5, 0.85, 1.15][flaps];
    const flapDragIncrement = [0, 0.012, 0.032, 0.058][flaps];
    const stallAlphaRad = (15 + flaps * 1.1) * RADIANS_PER_DEGREE;
    const alphaZeroLiftRad = 2 * RADIANS_PER_DEGREE;
    let liftCoefficient = 0.32 + 5.2 * (alpha - alphaZeroLiftRad) + flapLiftIncrement;
    s.stalled = alpha > stallAlphaRad || (!s.onGround && s.indicatedAirspeedKt < 105);
    if (alpha > stallAlphaRad) {
      const beyondStall = alpha - stallAlphaRad;
      liftCoefficient = 1.48 + flapLiftIncrement * 0.4 - beyondStall * 1.8;
    }
    liftCoefficient = clamp(liftCoefficient, -0.55, 1.9);

    const spoilerLiftFactor = 1 - c.spoilers * 0.55;
    // Ground effect reduces wingtip-vortex losses close to the runway. This bounded
    // approximation fades with height and is not used as a replacement for an aero table.
    const heightAboveGroundM = Math.max(0, altitudeM - this.groundElevationM);
    const groundEffectFactor =
      1 + 0.05 * Math.exp(-4 * heightAboveGroundM / this.config.wingSpanM);
    const liftN =
      qbar * this.config.wingAreaM2 * liftCoefficient * spoilerLiftFactor * groundEffectFactor;
    const inducedDragFactor = 1 / (Math.PI * 0.82 * (this.config.wingSpanM ** 2 / this.config.wingAreaM2));
    const parasiteDragCoefficient =
      0.021 +
      flapDragIncrement +
      s.gearExtension * 0.018 +
      c.spoilers * 0.12;
    const dragCoefficient = parasiteDragCoefficient + inducedDragFactor * liftCoefficient * liftCoefficient;
    const dragN = qbar * this.config.wingAreaM2 * dragCoefficient;
    const sideForceN = qbar * this.config.wingAreaM2 * (-0.78 * beta);

    // Resolve drag/lift into the body longitudinal and vertical axes.
    const fxAero = thrustN - dragN * Math.cos(alpha) - liftN * Math.sin(alpha);
    const fyAero = sideForceN;
    const fzAero = dragN * Math.sin(alpha) - liftN * Math.cos(alpha);

    // Five-wheel runway contact model: nose wheel plus four main wheels.
    // Each contact resolves body velocity at its location (including p/q/r),
    // nose-wheel steering, longitudinal slip, lateral slip angle, tyre friction
    // circle, rolling resistance and individual brake torque.
    let fxGround = 0;
    let fyGround = 0;
    let yawGroundMoment = 0;
    let maxWheelSlipRatio = 0;
    let maxWheelSlipAngleDeg = 0;
    if (s.onGround) {
      if (this.gearImpactRecoverySeconds > 0) {
        this.gearImpactRecoverySeconds = Math.max(0, this.gearImpactRecoverySeconds - dt);
        const recovery = this.gearImpactRecoverySeconds / LANDING_GEAR_IMPACT_RECOVERY_SECONDS;
        s.gearCompressionM = 0.10 + (this.gearImpactPeakCompressionM - 0.10) * recovery * recovery;
        s.gearLoadG = 1 + (this.gearImpactPeakLoadG - 1) * recovery;
      } else {
        s.gearCompressionM = 0.10;
        s.gearLoadG = 1;
      }
      const wheelContacts = A320_WHEEL_CONTACTS;
      const totalNormalLoad = Math.max(0, this.config.massKg * G - liftN * Math.cos(phi));
      const longitudinalAcceleration = fxAero / this.config.massKg - Math.sign(velocity.u || 1) * c.brakes * G * 0.16;
      const nominalNoseShare = wheelContacts.filter(wheel => wheel.nose).reduce((sum, wheel) => sum + wheel.share, 0);
      const noseShare = clamp(nominalNoseShare - longitudinalAcceleration * 1.55 / (A320_WHEELBASE_M * G), 0.035, 0.14);
      const lateralAcceleration = fyAero / this.config.massKg;
      const leftMainFraction = clamp(0.5 + lateralAcceleration * 1.55 / (A320_MAIN_GEAR_TRACK_M * G), 0.35, 0.65);
      const mainWheelCountPerSide = wheelContacts.filter(wheel => !wheel.nose && wheel.y < 0).length;
      const noseWheelCount = wheelContacts.filter(wheel => wheel.nose).length;
      const noseSteering = c.yaw * 0.42 * (1 - smoothstep(airspeed, 12, 35));

      wheelContacts.forEach((wheel, index) => {
        const pointLongitudinal = velocity.u + rates.q * wheel.z - rates.r * wheel.y;
        const pointLateral = velocity.v + rates.r * wheel.x - rates.p * wheel.z;
        const steer = wheel.nose ? noseSteering : 0;
        const cosSteer = Math.cos(steer);
        const sinSteer = Math.sin(steer);
        const wheelLongitudinal = pointLongitudinal * cosSteer + pointLateral * sinSteer;
        const wheelLateral = -pointLongitudinal * sinSteer + pointLateral * cosSteer;
        const wheelOmega = this.wheelAngularSpeeds[index];
        const wheelCircumferentialSpeed = wheelOmega * wheel.radius;
        const slipSpeed = wheelCircumferentialSpeed - wheelLongitudinal;
        const slipRatio = slipSpeed / Math.max(2, Math.abs(wheelLongitudinal), Math.abs(wheelCircumferentialSpeed));
        const slipAngle = Math.atan2(wheelLateral, Math.max(2, Math.abs(wheelLongitudinal)));
        maxWheelSlipRatio = Math.max(maxWheelSlipRatio, Math.abs(slipRatio));
        maxWheelSlipAngleDeg = Math.max(maxWheelSlipAngleDeg, Math.abs(slipAngle * DEGREES_PER_RADIAN));

        const wheelLoadShare = wheel.nose
          ? noseShare / noseWheelCount
          : (1 - noseShare) * (wheel.y < 0 ? leftMainFraction : 1 - leftMainFraction) / mainWheelCountPerSide;
        const normalLoad = totalNormalLoad * wheelLoadShare;
        const frictionLimit = normalLoad * 0.72;
        let longitudinalForce = slipSpeed * 18_000;
        longitudinalForce -= Math.sign(wheelLongitudinal) * normalLoad * 0.012;
        // Static tyre friction holds the aircraft when the parking brake is set
        // and wheel contact speed is near zero. The force is bounded by each
        // contact's friction-circle capacity and balances the available net thrust.
        if (c.brakes >= 0.5 && Math.abs(wheelLongitudinal) < 1.0) {
          longitudinalForce = -Math.sign(fxAero) * Math.min(
            Math.abs(fxAero) * wheel.share,
            frictionLimit
          );
        }
        let lateralForce = -wheelLateral * 18_000;

        // Combined-slip friction circle prevents independent longitudinal and
        // lateral forces from exceeding the available tyre/runway friction.
        const combinedForce = Math.hypot(longitudinalForce, lateralForce);
        if (combinedForce > frictionLimit && combinedForce > 0) {
          const scale = frictionLimit / combinedForce;
          longitudinalForce *= scale;
          lateralForce *= scale;
        }

        const forceX = longitudinalForce * cosSteer - lateralForce * sinSteer;
        const forceY = longitudinalForce * sinSteer + lateralForce * cosSteer;
        fxGround += forceX;
        fyGround += forceY;
        yawGroundMoment += wheel.x * forceY - wheel.y * forceX;

        const contactTorque = -longitudinalForce * wheel.radius;
        const brakeTorque = c.brakes * (wheel.nose ? 11_000 : 20_000);
        const brakeDirection = Math.abs(wheelOmega) > 0.5
          ? Math.sign(wheelOmega)
          : Math.sign(contactTorque);
        let nextWheelOmega: number;
        if (c.brakes > 0 && Math.abs(wheelOmega) < 0.5 && Math.abs(contactTorque) <= brakeTorque) {
          nextWheelOmega = 0;
        } else {
          nextWheelOmega = wheelOmega + (
            contactTorque - brakeTorque * brakeDirection
          ) / (wheel.nose ? 9 : 22) * dt;
          if (c.brakes > 0 && wheelOmega * nextWheelOmega < 0) nextWheelOmega = 0;
        }
        this.wheelAngularSpeeds[index] = clamp(nextWheelOmega, -220, 220);
      });
    }
    s.wheelSlipRatio = maxWheelSlipRatio;
    s.wheelSlipAngleDeg = maxWheelSlipAngleDeg;
    s.wheelRotationRateRadS =
      this.wheelAngularSpeeds.reduce((sum, omega) => sum + omega, 0) / this.wheelAngularSpeeds.length;

    const sinPhi = Math.sin(phi), cosPhi = Math.cos(phi);
    const sinTheta = Math.sin(theta), cosTheta = Math.cos(theta);

    // Gravity resolved into body FRD axes.
    const gravityBodyX = -G * sinTheta;
    const gravityBodyY = G * sinPhi * cosTheta;
    const gravityBodyZ = G * cosPhi * cosTheta;

    // Translational rigid-body equations in body axes, including rotational coupling.
    const uDot =
      (fxAero + fxGround) / this.config.massKg +
      gravityBodyX -
      rates.q * velocity.w +
      rates.r * velocity.v;
    const vDot =
      (fyAero + fyGround) / this.config.massKg +
      gravityBodyY -
      rates.r * velocity.u +
      rates.p * velocity.w;
    const wDot =
      fzAero / this.config.massKg +
      gravityBodyZ -
      rates.p * velocity.v +
      rates.q * velocity.u;

    velocity.u = clamp(velocity.u + uDot * dt, 0, 270);
    velocity.v = clamp(velocity.v + vDot * dt, -90, 90);
    velocity.w = clamp(velocity.w + wDot * dt, -90, 90);

    // Dimensionless angular rates for the aerodynamic moment model.
    const safeSpeed = Math.max(airspeed, 20);
    const pHat = rates.p * this.config.wingSpanM / (2 * safeSpeed);
    const qHat = rates.q * this.config.meanAerodynamicChordM / (2 * safeSpeed);
    const rHat = rates.r * this.config.wingSpanM / (2 * safeSpeed);

    const rollMomentCoefficient = -0.13 * beta - 0.52 * pHat + 0.085 * c.roll;
    const rotationBlend = smoothstep(airspeed, 68, 70);
    // Approximate 1-g trim alpha from current dynamic pressure and flap lift.
    // This gives neutral stick a speed-dependent level-flight reference.
    const effectiveLiftArea = Math.max(
      1,
      qbar * this.config.wingAreaM2 * spoilerLiftFactor * groundEffectFactor
    );
    const requiredLiftCoefficient = this.config.massKg * G / effectiveLiftArea;
    const trimAlphaRad = clamp(
      alphaZeroLiftRad + (requiredLiftCoefficient - flapLiftIncrement) / 5.2,
      2 * RADIANS_PER_DEGREE,
      stallAlphaRad - 6 * RADIANS_PER_DEGREE
    );

    // Pilot pitch is a small offset from the trimmed alpha in flight. On the runway
    // it adds stronger rotation authority as the aircraft approaches Vr.
    const commandedAlphaRad = s.onGround
      ? alphaZeroLiftRad + clamp(c.pitch, -1, 1) * 0.12 * rotationBlend
      : clamp(
          trimAlphaRad + clamp(c.pitch, -1, 1) * 0.025,
          0,
          stallAlphaRad - 4 * RADIANS_PER_DEGREE
        );
    const pitchMomentCoefficient =
      -0.85 * (alpha - commandedAlphaRad) -
      16 * qHat;
    const yawMomentCoefficient = 0.22 * beta - 0.36 * rHat + 0.06 * c.yaw;

    const rollMomentNm =
      qbar * this.config.wingAreaM2 * this.config.wingSpanM * rollMomentCoefficient;
    const pitchMomentNm =
      qbar * this.config.wingAreaM2 * this.config.meanAerodynamicChordM * pitchMomentCoefficient;
    const yawMomentNm =
      qbar * this.config.wingAreaM2 * this.config.wingSpanM * yawMomentCoefficient +
      yawGroundMoment;

    // Euler's rigid-body rotational equations for a diagonal inertia approximation.
    const pDot =
      (rollMomentNm + (this.config.inertiaPitchKgM2 - this.config.inertiaYawKgM2) * rates.q * rates.r) /
      this.config.inertiaRollKgM2;
    const qDot =
      (pitchMomentNm + (this.config.inertiaYawKgM2 - this.config.inertiaRollKgM2) * rates.r * rates.p) /
      this.config.inertiaPitchKgM2;
    const rDot =
      (yawMomentNm + (this.config.inertiaRollKgM2 - this.config.inertiaPitchKgM2) * rates.p * rates.q) /
      this.config.inertiaYawKgM2;

    rates.p = clamp(rates.p + pDot * dt, -1.2, 1.2);
    rates.q = clamp(rates.q + qDot * dt, -0.8, 0.8);
    rates.r = clamp(rates.r + rDot * dt, -0.7, 0.7);

    // 3-2-1 Euler-rate kinematics.
    const safeCosTheta = Math.max(0.2, Math.abs(cosTheta)) * Math.sign(cosTheta || 1);
    const phiDot = rates.p + Math.tan(theta) * (rates.q * sinPhi + rates.r * cosPhi);
    const thetaDot = rates.q * cosPhi - rates.r * sinPhi;
    const psiDot = (rates.q * sinPhi + rates.r * cosPhi) / safeCosTheta;

    let nextPhi = clamp(phi + phiDot * dt, -75 * RADIANS_PER_DEGREE, 75 * RADIANS_PER_DEGREE);
    const nextTheta = clamp(theta + thetaDot * dt, -25 * RADIANS_PER_DEGREE, 28 * RADIANS_PER_DEGREE);
    const nextPsi = (psi + psiDot * dt) % (2 * Math.PI);

    if (s.onGround) {
      nextPhi = clamp(nextPhi, -3 * RADIANS_PER_DEGREE, 3 * RADIANS_PER_DEGREE);
      rates.p *= 0.55;
    }

    s.bankDeg = nextPhi * DEGREES_PER_RADIAN;
    s.pitchDeg = nextTheta * DEGREES_PER_RADIAN;
    s.headingDeg = wrap360(nextPsi * DEGREES_PER_RADIAN);

    // Enforce a runway contact constraint until the takeoff criteria are met.
    let nedVelocity = bodyToNed(velocity, nextPhi, nextTheta, nextPsi);
    const weightN = this.config.massKg * G;
    const liftWorldN = liftN * Math.cos(nextPhi) + thrustN * Math.sin(nextTheta);
    let justTookOff = false;

    if (s.onGround) {
      constrainGroundVerticalVelocity(velocity, nextPhi, nextTheta);
      nedVelocity = bodyToNed(velocity, nextPhi, nextTheta, nextPsi);

      const takeoffReady =
        velocity.u >= 70 &&
        s.pitchDeg >= 4.5 &&
        liftWorldN >= weightN &&
        c.gearDown;

      if (takeoffReady) {
        s.onGround = false;
        s.gearCompressionM = 0;
        s.gearLoadG = 0;
        this.gearImpactRecoverySeconds = 0;
        justTookOff = true;
      } else {
        s.altitudeM = this.groundElevationM + GROUND_CLEARANCE_M;
      }
    }

    if (!s.onGround) {
      s.gearCompressionM = 0;
      s.gearLoadG = 0;
      s.east += nedVelocity.east * dt;
      s.north += nedVelocity.north * dt;
      s.altitudeM -= nedVelocity.down * dt;

      // The rotation step begins at runway height with zero vertical velocity.
      // Do not immediately process that same height as a touchdown; allow the next
      // integration step to accelerate upward under lift before testing ground contact.
      const runwayContactHeightM = this.groundElevationM + GROUND_CLEARANCE_M;
      const descendingIntoRunway = nedVelocity.down > 0.15;
      const belowRunwayContactPlane = s.altitudeM < runwayContactHeightM - 0.15;
      if (
        !justTookOff &&
        s.altitudeM <= runwayContactHeightM + 0.05 &&
        (descendingIntoRunway || belowRunwayContactPlane)
      ) {
        const sinkRateMps = Math.max(0, nedVelocity.down);
        const gearImpact = estimateLandingGearImpact(sinkRateMps);
        const unsafeLanding =
          !c.gearDown ||
          gearImpact.overLimit ||
          Math.abs(s.bankDeg) > 12 ||
          s.pitchDeg < -5 ||
          s.pitchDeg > 14;

        if (unsafeLanding) {
          const reason = !c.gearDown
            ? "Landing with gear retracted"
            : gearImpact.overLimit
              ? "Landing gear overload / excessive touchdown sink rate"
              : "Unsafe landing attitude";
          this.crash(reason);
          return;
        }

        this.gearImpactPeakCompressionM = gearImpact.compressionM;
        this.gearImpactPeakLoadG = gearImpact.peakLoadG;
        this.gearImpactRecoverySeconds = LANDING_GEAR_IMPACT_RECOVERY_SECONDS;
        s.gearCompressionM = gearImpact.compressionM;
        s.gearLoadG = gearImpact.peakLoadG;
        s.touchdownRateFpm = gearImpact.touchdownRateFpm;
        s.onGround = true;
        s.altitudeM = this.groundElevationM + GROUND_CLEARANCE_M;
        constrainGroundVerticalVelocity(velocity, nextPhi, nextTheta);
        rates.p *= 0.35;
        rates.q *= 0.45;
        rates.r *= 0.55;
      }
    } else {
      s.east += nedVelocity.east * dt;
      s.north += nedVelocity.north * dt;
      s.altitudeM = this.groundElevationM + GROUND_CLEARANCE_M;
    }

    if (s.onGround && velocity.u < 0.25) {
      velocity.u = Math.abs(velocity.u) < 1e-9 ? 0 : Math.max(0, velocity.u);
      velocity.v = Math.abs(velocity.v) < 1e-9 ? 0 : velocity.v * 0.95;
      velocity.w = 0;
    }

    const updatedNedVelocity = bodyToNed(velocity, nextPhi, nextTheta, nextPsi);
    const updatedAirspeed = magnitude3(velocity.u, velocity.v, velocity.w);
    const updatedRho = airDensityAtAltitude(s.altitudeM);
    const updatedIasKt = updatedAirspeed * Math.sqrt(updatedRho / GRAVITY_AT_SEA_LEVEL) * KNOTS_PER_MPS;

    s.speedMps = updatedAirspeed;
    s.verticalSpeedMps = -updatedNedVelocity.down;
    s.indicatedAirspeedKt = updatedIasKt;
    s.angleOfAttackDeg = alpha * DEGREES_PER_RADIAN;
    s.sideslipDeg = beta * DEGREES_PER_RADIAN;
    s.bodyRollRateDegS = rates.p * DEGREES_PER_RADIAN;
    s.bodyPitchRateDegS = rates.q * DEGREES_PER_RADIAN;
    s.bodyYawRateDegS = rates.r * DEGREES_PER_RADIAN;
    s.yawRateDeg = s.bodyYawRateDegS;
    s.radioAltitudeFt = Math.max(0, s.altitudeM - this.groundElevationM) / METRES_PER_FOOT;
    s.gLoad = clamp(liftN * Math.cos(nextPhi) / Math.max(weightN, 1), -1, 4);
    s.overspeed = updatedIasKt > 350;

    const fuelFlowKgPerSecond = c.engineRunning ? 0.34 + throttleAboveIdle * 1.65 : 0;
    s.fuelKg = Math.max(0, s.fuelKg - fuelFlowKgPerSecond * dt);
    if (s.fuelKg <= 0) {
      c.engineRunning = false;
      c.thrust = 0;
    }

    s.flightTime += dt;
  }

  private crash(reason: string): void {
    this.state.crash = true;
    this.state.crashReason = reason;
    this.controls.thrust = 0;
    this.controls.autopilot = false;
    this.controls.autothrust = false;
  }

  /** Indicated airspeed in knots; the rendered HUD should use this, not TAS. */
  get speedKt(): number {
    return this.state.indicatedAirspeedKt;
  }

  get trueAirspeedKt(): number {
    return this.state.speedMps * KNOTS_PER_MPS;
  }

  get altitudeFt(): number {
    return this.state.altitudeM / METRES_PER_FOOT;
  }

  get verticalSpeedFpm(): number {
    return this.state.verticalSpeedMps * 196.8503937008;
  }
}

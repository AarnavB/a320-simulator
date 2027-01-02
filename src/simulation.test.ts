import { describe, expect, it } from "vitest";
import {
  A320Simulation,
  DEFAULT_CONFIG,
  SIMULATION_FIXED_STEP_SECONDS,
  GROUND_CLEARANCE_M,
  MAX_SUPPORTED_LANDING_MASS_KG,
  MAX_GEAR_SUPPORTED_LOAD_G,
  estimateLandingGearImpact
} from "./simulation";

function advanceAtFrameRate(sim: A320Simulation, seconds: number, fps: number): void {
  const frames = Math.round(seconds * fps);
  const frameDelta = 1 / fps;
  for (let frame = 0; frame < frames; frame++) sim.step(frameDelta);
}

function makePoweredAircraft(): A320Simulation {
  const sim = new A320Simulation();
  sim.controls.engineRunning = true;
  sim.controls.thrust = 0.65;
  sim.controls.brakes = 0;
  return sim;
}

describe("A320Simulation fixed-step integration", () => {
  it("uses a 120 Hz simulation time step", () => {
    expect(SIMULATION_FIXED_STEP_SECONDS).toBeCloseTo(1 / 120, 12);
  });

  it("produces the same state at 30, 60 and 144 render frames per second", () => {
    const thirtyFps = makePoweredAircraft();
    const sixtyFps = makePoweredAircraft();
    const oneFortyFourFps = makePoweredAircraft();

    advanceAtFrameRate(thirtyFps, 12, 30);
    advanceAtFrameRate(sixtyFps, 12, 60);
    advanceAtFrameRate(oneFortyFourFps, 12, 144);

    for (const field of [
      "east",
      "north",
      "altitudeM",
      "speedMps",
      "verticalSpeedMps",
      "headingDeg",
      "pitchDeg",
      "bankDeg",
      "fuelKg",
      "engineN1",
      "engineN2",
      "flightTime"
    ] as const) {
      expect(thirtyFps.state[field], field).toBeCloseTo(sixtyFps.state[field], 8);
      expect(thirtyFps.state[field], field).toBeCloseTo(oneFortyFourFps.state[field], 8);
    }
  });

  it("accelerates only when an engine is running and brakes are released", () => {
    const sim = makePoweredAircraft();
    advanceAtFrameRate(sim, 8, 60);

    expect(sim.state.engineN1).toBeGreaterThan(20);
    expect(sim.state.engineN2).toBeGreaterThan(60);
    expect(sim.state.engineN2).toBeLessThanOrEqual(100);
    expect(sim.state.speedMps).toBeGreaterThan(5);
    expect(sim.state.fuelKg).toBeLessThan(DEFAULT_CONFIG.initialFuelKg);
  });

  it("spawns the aircraft with its landing gear at runway height", () => {
    const sim = new A320Simulation({ airportElevationM: 1450 });
    expect(sim.state.onGround).toBe(true);
    expect(sim.state.altitudeM - 1450).toBeCloseTo(GROUND_CLEARANCE_M, 8);
    expect(GROUND_CLEARANCE_M).toBeGreaterThan(2.7);
    expect(sim.state.gearCompressionM).toBeCloseTo(0.10, 8);
    expect(sim.state.gearLoadG).toBeCloseTo(1, 8);
  });

  it("sequences the landing gear and keeps extension and doors in fixed-step state", () => {
    const sim = new A320Simulation();
    sim.controls.gearDown = false;

    advanceAtFrameRate(sim, 0.30, 60);
    expect(sim.state.gearPhase).toBe("hydraulic-delay");
    expect(sim.state.gearExtension).toBe(1);
    expect(sim.state.gearDoorsOpen).toBe(0);

    advanceAtFrameRate(sim, 1.30, 60);
    expect(sim.state.gearPhase).toBe("moving-gear");
    expect(sim.state.gearExtension).toBe(1);
    expect(sim.state.gearDoorsOpen).toBe(1);

    advanceAtFrameRate(sim, 1.80, 60);
    expect(sim.state.gearExtension).toBeGreaterThan(0);
    expect(sim.state.gearExtension).toBeLessThan(1);
    expect(sim.state.gearDoorsOpen).toBe(1);

    advanceAtFrameRate(sim, 2.85, 60);
    expect(sim.state.gearPhase).toBe("idle");
    expect(sim.state.gearExtension).toBe(0);
    expect(sim.state.gearDoorsOpen).toBe(0);
  });

  it("rejects aircraft configurations above the supported A320neo landing-mass limit", () => {
    expect(MAX_SUPPORTED_LANDING_MASS_KG).toBe(68_400);
    expect(() => new A320Simulation({ massKg: MAX_SUPPORTED_LANDING_MASS_KG + 1 })).toThrow(RangeError);
    expect(() => new A320Simulation({ massKg: MAX_SUPPORTED_LANDING_MASS_KG })).not.toThrow();
  });

  it("estimates tyre/oleo impact loads and flags touchdown overloads", () => {
    const firm = estimateLandingGearImpact(2.0);
    expect(firm.touchdownRateFpm).toBeCloseTo(393.7, 0);
    expect(firm.peakLoadG).toBeGreaterThan(1);
    expect(firm.peakLoadG).toBeLessThan(MAX_GEAR_SUPPORTED_LOAD_G);
    expect(firm.compressionM).toBeGreaterThan(0.10);
    expect(firm.overLimit).toBe(false);
    expect(estimateLandingGearImpact(4.3).overLimit).toBe(true);
    expect(estimateLandingGearImpact(Number.NaN).touchdownRateFpm).toBe(0);
  });

  it("models tyre slip and releases the aircraft when wheel brakes are released", () => {
    const sim = new A320Simulation();
    sim.controls.engineRunning = true;
    sim.controls.thrust = 1;
    sim.controls.brakes = 0;
    advanceAtFrameRate(sim, 10, 60);

    expect(sim.state.speedMps).toBeGreaterThan(12);
    expect(Number.isFinite(sim.state.wheelSlipRatio)).toBe(true);
    expect(Number.isFinite(sim.state.wheelSlipAngleDeg)).toBe(true);
    expect(sim.state.wheelRotationRateRadS).toBeGreaterThan(0);
  });

  it("holds position with the parking brake applied at idle thrust", () => {
    const sim = new A320Simulation();
    sim.controls.engineRunning = true;
    sim.controls.thrust = 0.25;
    sim.controls.brakes = 0.7;

    advanceAtFrameRate(sim, 8, 60);

    expect(sim.state.speedMps).toBeLessThan(0.1);
    expect(sim.state.onGround).toBe(true);
  });

  it("leaves the runway only after the wing can support the aircraft", () => {
    const sim = new A320Simulation();
    sim.controls.engineRunning = true;
    sim.controls.thrust = 1;
    sim.controls.brakes = 0;
    sim.controls.pitch = 0.8;
    sim.controls.flaps = 1;
    sim.controls.gearDown = true;

    let peakAltitudeM = sim.state.altitudeM;
    let reachedAirborne = false;
    let peakGLoad = sim.state.gLoad;
    let peakPitchDeg = sim.state.pitchDeg;
    let peakIasKt = sim.state.indicatedAirspeedKt;
    for (let frame = 0; frame < 60 * 60; frame++) {
      sim.step(1 / 60);
      if (!sim.state.onGround) {
        reachedAirborne = true;
        // Release the W-key rotation input after lift-off, as a pilot would.
        sim.controls.pitch = 0;
      }
      peakAltitudeM = Math.max(peakAltitudeM, sim.state.altitudeM);
      peakGLoad = Math.max(peakGLoad, sim.state.gLoad);
      peakPitchDeg = Math.max(peakPitchDeg, sim.state.pitchDeg);
      peakIasKt = Math.max(peakIasKt, sim.state.indicatedAirspeedKt);
    }

    expect(
      sim.state.crash,
      JSON.stringify({
        crashReason: sim.state.crashReason,
        onGround: sim.state.onGround,
        altitudeM: sim.state.altitudeM,
        peakAltitudeM,
        reachedAirborne,
        speedMps: sim.state.speedMps,
        indicatedAirspeedKt: sim.state.indicatedAirspeedKt,
        angleOfAttackDeg: sim.state.angleOfAttackDeg,
        pitchDeg: sim.state.pitchDeg,
        verticalSpeedMps: sim.state.verticalSpeedMps
      })
    ).toBe(false);
    expect(
      reachedAirborne,
      JSON.stringify({ peakAltitudeM, peakGLoad, peakPitchDeg, peakIasKt, finalState: sim.state })
    ).toBe(true);
    expect(
      peakAltitudeM,
      JSON.stringify({ peakAltitudeM, peakGLoad, peakPitchDeg, peakIasKt, finalState: sim.state })
    ).toBeGreaterThan(25);
    expect(sim.state.indicatedAirspeedKt).toBeGreaterThan(105);
    expect(sim.state.stalled).toBe(false);
  });

  it("does not create engine thrust when the engines are stopped", () => {
    const sim = new A320Simulation();
    sim.controls.thrust = 1;
    sim.controls.engineRunning = false;

    advanceAtFrameRate(sim, 5, 60);

    expect(sim.state.engineN1).toBe(0);
    expect(sim.state.engineN2).toBe(0);
    expect(sim.state.speedMps).toBe(0);
    expect(sim.state.flightTime).toBeCloseTo(5, 8);
  });

  it("converts local airport elevation and heading when resetting", () => {
    const sim = makePoweredAircraft();
    advanceAtFrameRate(sim, 2, 60);
    sim.setAirport(200, 95);

    expect(sim.state.altitudeM).toBeCloseTo(200 * 0.3048 + GROUND_CLEARANCE_M, 8);
    expect(sim.state.headingDeg).toBe(95);
    expect(sim.state.targetHeadingDeg).toBe(95);
    expect(sim.state.fuelKg).toBe(DEFAULT_CONFIG.initialFuelKg);
    expect(sim.state.flightTime).toBe(0);
    expect(sim.state.engineN1).toBe(0);
    expect(sim.controls.engineRunning).toBe(false);
    expect(sim.controls.brakes).toBe(0.7);
  });

  it("normalises the pilot controls before integrating forces", () => {
    const sim = new A320Simulation();
    sim.controls.pitch = 4;
    sim.controls.roll = -4;
    sim.controls.yaw = 7;
    sim.controls.thrust = 4;
    sim.controls.brakes = -3;
    sim.controls.spoilers = 4;
    sim.controls.flaps = 9;

    sim.step(SIMULATION_FIXED_STEP_SECONDS);

    expect(sim.controls.pitch).toBe(1);
    expect(sim.controls.roll).toBe(-1);
    expect(sim.controls.yaw).toBe(1);
    expect(sim.controls.thrust).toBe(1);
    expect(sim.controls.brakes).toBe(0);
    expect(sim.controls.spoilers).toBe(1);
    expect(sim.controls.flaps).toBe(3);
  });

  it("ignores negative, zero and non-finite frame deltas", () => {
    const sim = new A320Simulation();

    sim.step(-1);
    sim.step(0);
    sim.step(Number.NaN);
    sim.step(Number.POSITIVE_INFINITY);

    expect(sim.state.flightTime).toBe(0);
    sim.step(SIMULATION_FIXED_STEP_SECONDS);
    expect(sim.state.flightTime).toBeCloseTo(SIMULATION_FIXED_STEP_SECONDS, 12);
  });

  it("reports indicated airspeed separately from true airspeed", () => {
    const sim = makePoweredAircraft();
    advanceAtFrameRate(sim, 6, 60);

    expect(sim.state.indicatedAirspeedKt).toBeGreaterThan(0);
    expect(sim.speedKt).toBe(sim.state.indicatedAirspeedKt);
    expect(sim.trueAirspeedKt).toBeCloseTo(sim.state.speedMps * 1.9438444924406, 8);
    expect(Number.isFinite(sim.state.angleOfAttackDeg)).toBe(true);
    expect(Number.isFinite(sim.state.sideslipDeg)).toBe(true);
  });
});

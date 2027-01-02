import { describe, expect, it } from "vitest";
import {
  advanceLandingGearMotion,
  createLandingGearMotionState,
  GEAR_FULL_CYCLE_SECONDS
} from "./landing-gear-sequence";

function advanceFor(state: ReturnType<typeof createLandingGearMotionState>, requestedDown: boolean, seconds: number) {
  let next = state;
  const frames = Math.ceil(seconds / 0.05);
  for (let index = 0; index < frames; index++) {
    next = advanceLandingGearMotion(next, requestedDown, Math.min(0.05, seconds - index * 0.05));
  }
  return next;
}

describe("hydraulic-style landing-gear sequencing", () => {
  it("waits for hydraulic pressure before doors or legs move", () => {
    const waiting = advanceLandingGearMotion(createLandingGearMotionState(false), true, 0.30);
    expect(waiting.phase).toBe("hydraulic-delay");
    expect(waiting.extension).toBe(0);
    expect(waiting.doorsOpen).toBe(0);
  });

  it("opens doors, moves the leg and closes doors over a multi-second cycle", () => {
    let state = createLandingGearMotionState(false);
    state = advanceFor(state, true, 0.45 + 1.15);
    expect(state.phase).toBe("moving-gear");
    expect(state.doorsOpen).toBe(1);
    expect(state.extension).toBe(0);
    state = advanceFor(state, true, 1.8);
    expect(state.extension).toBeGreaterThan(0);
    expect(state.extension).toBeLessThan(1);
    expect(state.doorsOpen).toBe(1);
    state = advanceFor(state, true, GEAR_FULL_CYCLE_SECONDS);
    expect(state.phase).toBe("idle");
    expect(state.extension).toBe(1);
    expect(state.doorsOpen).toBe(0);
  });

  it("reverses mid-cycle without snapping the assembly", () => {
    let state = advanceFor(createLandingGearMotionState(true), false, 0.45 + 1.15 + 1.2);
    const extension = state.extension;
    state = advanceLandingGearMotion(state, true, 0.10);
    expect(state.phase).toBe("hydraulic-delay");
    expect(state.extension).toBeCloseTo(extension, 8);
    expect(state.doorsOpen).toBeGreaterThan(0);
  });

  it("ignores invalid frame deltas", () => {
    const state = createLandingGearMotionState(true);
    expect(advanceLandingGearMotion(state, false, -1).extension).toBe(1);
    expect(advanceLandingGearMotion(state, true, Number.NaN)).toEqual(state);
  });
});

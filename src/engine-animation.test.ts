import { describe, expect, it } from "vitest";
import {
  advanceFanSpoolRpm,
  advanceHighPressureSpoolRpm,
  LEAP1A_FAN_DIAMETER_M,
  LEAP1A_FAN_TIP_RADIUS_M,
  LEAP1A_N1_MAX_LIMIT_RPM,
  LEAP1A_N1_RPM_AT_100_PERCENT,
  LEAP1A_N2_MAX_LIMIT_RPM,
  LEAP1A_N2_RPM_AT_100_PERCENT,
  leap1aN1PercentToRpm,
  leap1aN2PercentToRpm
} from "./engine-animation";

describe("LEAP-1A visible low-pressure spool", () => {
  it("uses the published 78-inch fan envelope", () => {
    expect(LEAP1A_FAN_DIAMETER_M).toBeCloseTo(1.9812, 4);
    expect(LEAP1A_FAN_TIP_RADIUS_M).toBeCloseTo(0.9906, 4);
  });

  it("uses the certified 100% N1 reference speed", () => {
    expect(LEAP1A_N1_RPM_AT_100_PERCENT).toBe(3856);
    expect(LEAP1A_N1_MAX_LIMIT_RPM).toBe(3894);
    expect(leap1aN1PercentToRpm(100)).toBe(3856);
  });

  it("retains idle rotation and clamps the N1 command", () => {
    expect(leap1aN1PercentToRpm(20)).toBeCloseTo(771.2, 1);
    expect(leap1aN1PercentToRpm(-5)).toBe(0);
    expect(leap1aN1PercentToRpm(150)).toBe(3856);
  });

  it("spools smoothly toward target rpm instead of snapping to throttle", () => {
    const first = advanceFanSpoolRpm(0, 100, 1 / 60);
    const second = advanceFanSpoolRpm(first, 100, 1 / 60);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(second);
    expect(second).toBeLessThan(3856);
  });

  it("spools down smoothly after throttle reduction or shutdown", () => {
    const first = advanceFanSpoolRpm(3000, 20, 1 / 60);
    expect(first).toBeLessThan(3000);
    expect(first).toBeGreaterThan(771.2);
    expect(() => advanceFanSpoolRpm(0, 50, 0.01, 0)).toThrow(RangeError);
  });
});


describe("LEAP-1A independent high-pressure N2 spool", () => {
  it("uses the certified N2 100% reference and maximum rotational speed", () => {
    expect(LEAP1A_N2_RPM_AT_100_PERCENT).toBe(16645);
    expect(LEAP1A_N2_MAX_LIMIT_RPM).toBe(19391);
    expect(leap1aN2PercentToRpm(100)).toBe(16645);
  });

  it("maps the documented simulator idle approximation and clamps commands", () => {
    expect(leap1aN2PercentToRpm(60)).toBeCloseTo(9987, 1);
    expect(leap1aN2PercentToRpm(-2)).toBe(0);
    expect(leap1aN2PercentToRpm(120)).toBe(16645);
  });

  it("spools independently up and down with first-order inertia", () => {
    const first = advanceHighPressureSpoolRpm(0, 100, 1 / 60);
    const second = advanceHighPressureSpoolRpm(first, 100, 1 / 60);
    expect(first).toBeGreaterThan(0);
    expect(second).toBeGreaterThan(first);
    expect(second).toBeLessThan(16645);

    const down = advanceHighPressureSpoolRpm(12000, 60, 1 / 60);
    expect(down).toBeLessThan(12000);
    expect(down).toBeGreaterThan(9987);
    expect(() => advanceHighPressureSpoolRpm(0, 80, 0.01, 0)).toThrow(RangeError);
  });
});

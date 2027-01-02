import { describe, expect, it } from "vitest";
import {
  advanceFanSpoolRpm,
  LEAP1A_N1_MAX_LIMIT_RPM,
  LEAP1A_N1_RPM_AT_100_PERCENT,
  leap1aN1PercentToRpm
} from "./engine-animation";

describe("LEAP-1A visible low-pressure spool", () => {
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

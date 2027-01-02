export const LEAP1A_FAN_DIAMETER_M = 78 * 0.0254;
export const LEAP1A_FAN_TIP_RADIUS_M = LEAP1A_FAN_DIAMETER_M / 2;

export const LEAP1A_N1_RPM_AT_100_PERCENT = 3856;
export const LEAP1A_N1_MAX_LIMIT_RPM = 3894;

/** Convert the simulator's N1 percentage into the LEAP-1A LP-spool rpm. */
export function leap1aN1PercentToRpm(n1Percent: number): number {
  if (!Number.isFinite(n1Percent)) return 0;
  const boundedPercent = Math.max(0, Math.min(100, n1Percent));
  return boundedPercent * LEAP1A_N1_RPM_AT_100_PERCENT / 100;
}

/** First-order rotor inertia for the visible low-pressure spool. */
export function advanceFanSpoolRpm(
  currentRpm: number,
  n1Percent: number,
  dtSeconds: number,
  timeConstantSeconds = 0.42
): number {
  if (!Number.isFinite(currentRpm) || !Number.isFinite(dtSeconds) ||
      !Number.isFinite(timeConstantSeconds) || timeConstantSeconds <= 0) {
    throw new RangeError("Invalid fan-spool state.");
  }
  const targetRpm = leap1aN1PercentToRpm(n1Percent);
  const step = Math.max(0, Math.min(0.12, dtSeconds));
  const blend = 1 - Math.exp(-step / timeConstantSeconds);
  return currentRpm + (targetRpm - currentRpm) * blend;
}


export const LEAP1A_N2_RPM_AT_100_PERCENT = 16645;
export const LEAP1A_N2_MAX_LIMIT_RPM = 19391;

/** Convert simulated N2 percent into LEAP-1A high-pressure spool rpm. */
export function leap1aN2PercentToRpm(n2Percent: number): number {
  if (!Number.isFinite(n2Percent)) return 0;
  const boundedPercent = Math.max(0, Math.min(100, n2Percent));
  return boundedPercent * LEAP1A_N2_RPM_AT_100_PERCENT / 100;
}

/** First-order visual inertia for the independent high-pressure spool. */
export function advanceHighPressureSpoolRpm(
  currentRpm: number,
  n2Percent: number,
  dtSeconds: number,
  timeConstantSeconds = 0.24
): number {
  if (!Number.isFinite(currentRpm) || !Number.isFinite(dtSeconds) ||
      !Number.isFinite(timeConstantSeconds) || timeConstantSeconds <= 0) {
    throw new RangeError("Invalid high-pressure spool state.");
  }
  const targetRpm = leap1aN2PercentToRpm(n2Percent);
  const step = Math.max(0, Math.min(0.12, dtSeconds));
  const blend = 1 - Math.exp(-step / timeConstantSeconds);
  return currentRpm + (targetRpm - currentRpm) * blend;
}

export type LandingGearPhase = "idle" | "hydraulic-delay" | "opening-doors" | "moving-gear" | "closing-doors";

/** Visually paced simulation values, not measured Airbus actuator timing. */
export const GEAR_HYDRAULIC_START_DELAY_SECONDS = 0.45;
export const GEAR_DOOR_OPEN_SECONDS = 1.15;
export const GEAR_LEG_TRAVEL_SECONDS = 3.60;
export const GEAR_DOOR_CLOSE_SECONDS = 1.05;
export const GEAR_FULL_CYCLE_SECONDS =
  GEAR_HYDRAULIC_START_DELAY_SECONDS +
  GEAR_DOOR_OPEN_SECONDS +
  GEAR_LEG_TRAVEL_SECONDS +
  GEAR_DOOR_CLOSE_SECONDS;

export interface LandingGearMotionState {
  targetDown: boolean;
  /** 1 = fully extended, 0 = fully retracted. */
  extension: number;
  /** 1 = doors fully open, 0 = doors closed. */
  doorsOpen: number;
  phase: LandingGearPhase;
  elapsedSeconds: number;
  phaseStartExtension: number;
  phaseStartDoors: number;
}

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
const smoothStep = (value: number): number => {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
};

export function createLandingGearMotionState(initiallyDown = true): LandingGearMotionState {
  const extension = initiallyDown ? 1 : 0;
  return {
    targetDown: initiallyDown,
    extension,
    doorsOpen: 0,
    phase: "idle",
    elapsedSeconds: 0,
    phaseStartExtension: extension,
    phaseStartDoors: 0
  };
}

/** Sequential pump delay -> doors open -> leg travel -> doors close. */
export function advanceLandingGearMotion(
  state: LandingGearMotionState,
  requestedDown: boolean,
  deltaSeconds: number
): LandingGearMotionState {
  let next = state;
  if (requestedDown !== next.targetDown) {
    next = {
      ...next,
      targetDown: requestedDown,
      phase: "hydraulic-delay",
      elapsedSeconds: 0,
      phaseStartExtension: next.extension,
      phaseStartDoors: next.doorsOpen
    };
  }

  let remaining = Number.isFinite(deltaSeconds) ? Math.max(0, Math.min(deltaSeconds, 0.25)) : 0;
  let guard = 0;
  while (remaining > 1e-9 && next.phase !== "idle" && guard++ < 8) {
    const duration =
      next.phase === "hydraulic-delay" ? GEAR_HYDRAULIC_START_DELAY_SECONDS :
      next.phase === "opening-doors" ? GEAR_DOOR_OPEN_SECONDS :
      next.phase === "moving-gear" ? GEAR_LEG_TRAVEL_SECONDS :
      GEAR_DOOR_CLOSE_SECONDS;
    const consumed = Math.min(remaining, duration - next.elapsedSeconds);
    next = { ...next, elapsedSeconds: next.elapsedSeconds + consumed };
    remaining -= consumed;
    const progress = smoothStep(next.elapsedSeconds / duration);

    if (next.phase === "opening-doors") {
      next = { ...next, doorsOpen: next.phaseStartDoors + (1 - next.phaseStartDoors) * progress };
    } else if (next.phase === "moving-gear") {
      next = {
        ...next,
        extension: next.phaseStartExtension + ((next.targetDown ? 1 : 0) - next.phaseStartExtension) * progress,
        doorsOpen: 1
      };
    } else if (next.phase === "closing-doors") {
      next = { ...next, doorsOpen: 1 - progress };
    }

    if (next.elapsedSeconds >= duration - 1e-9) {
      if (next.phase === "hydraulic-delay") {
        next = { ...next, phase: "opening-doors", elapsedSeconds: 0, phaseStartDoors: next.doorsOpen };
      } else if (next.phase === "opening-doors") {
        next = { ...next, doorsOpen: 1, phase: "moving-gear", elapsedSeconds: 0, phaseStartExtension: next.extension };
      } else if (next.phase === "moving-gear") {
        next = { ...next, extension: next.targetDown ? 1 : 0, doorsOpen: 1, phase: "closing-doors", elapsedSeconds: 0 };
      } else {
        next = { ...next, doorsOpen: 0, phase: "idle", elapsedSeconds: 0, phaseStartExtension: next.extension, phaseStartDoors: 0 };
      }
    }
  }
  return next;
}

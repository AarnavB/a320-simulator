export const A320_GROUND_DATUM_M = 2.9;

/** Public A320neo planning dimensions used to place the gear. */
export const A320_LENGTH_M = 37.57;
export const A320_NOSE_GEAR_FROM_NOSE_M = 5.07;
export const A320_WHEELBASE_M = 12.64;
export const A320_MAIN_GEAR_TRACK_M = 7.59;
export const A320_MAIN_GEAR_WEIGHT_FRACTION = 0.939;
export const A320_NOSE_TIRE_RADIUS_M = 0.381;
export const A320_MAIN_TIRE_RADIUS_M = 0.5842;
export const A320_NOSE_TIRE_CENTRE_SPACING_M = 0.50;
export const A320_MAIN_TIRE_CENTRE_SPACING_M = 0.54;

/** Gear stations in body-FRD coordinates, measured from the aircraft centre datum. */
export const A320_NOSE_GEAR_STATION_M = A320_LENGTH_M / 2 - A320_NOSE_GEAR_FROM_NOSE_M;
export const A320_MAIN_GEAR_STATION_M = A320_NOSE_GEAR_STATION_M - A320_WHEELBASE_M;

export interface A320WheelContact {
  role: "nose-left" | "nose-right" | "main-left-inner" | "main-left-outer" | "main-right-inner" | "main-right-outer";
  /** Body axes: +x forward, +y right, +z down. */
  x: number;
  y: number;
  z: number;
  radius: number;
  /** Nominal fraction of aircraft weight carried by this tyre. */
  share: number;
  nose: boolean;
}

/** Six tyre contacts: twin nose tyres and twin tyres on each main-gear leg. */
export const A320_WHEEL_CONTACTS: readonly A320WheelContact[] = [
  {
    role: "nose-left",
    x: A320_NOSE_GEAR_STATION_M,
    y: -A320_NOSE_TIRE_CENTRE_SPACING_M / 2,
    z: A320_GROUND_DATUM_M,
    radius: A320_NOSE_TIRE_RADIUS_M,
    share: (1 - A320_MAIN_GEAR_WEIGHT_FRACTION) / 2,
    nose: true
  },
  {
    role: "nose-right",
    x: A320_NOSE_GEAR_STATION_M,
    y: A320_NOSE_TIRE_CENTRE_SPACING_M / 2,
    z: A320_GROUND_DATUM_M,
    radius: A320_NOSE_TIRE_RADIUS_M,
    share: (1 - A320_MAIN_GEAR_WEIGHT_FRACTION) / 2,
    nose: true
  },
  {
    role: "main-left-inner",
    x: A320_MAIN_GEAR_STATION_M,
    y: -(A320_MAIN_GEAR_TRACK_M - A320_MAIN_TIRE_CENTRE_SPACING_M) / 2,
    z: A320_GROUND_DATUM_M,
    radius: A320_MAIN_TIRE_RADIUS_M,
    share: A320_MAIN_GEAR_WEIGHT_FRACTION / 4,
    nose: false
  },
  {
    role: "main-left-outer",
    x: A320_MAIN_GEAR_STATION_M,
    y: -(A320_MAIN_GEAR_TRACK_M + A320_MAIN_TIRE_CENTRE_SPACING_M) / 2,
    z: A320_GROUND_DATUM_M,
    radius: A320_MAIN_TIRE_RADIUS_M,
    share: A320_MAIN_GEAR_WEIGHT_FRACTION / 4,
    nose: false
  },
  {
    role: "main-right-inner",
    x: A320_MAIN_GEAR_STATION_M,
    y: (A320_MAIN_GEAR_TRACK_M - A320_MAIN_TIRE_CENTRE_SPACING_M) / 2,
    z: A320_GROUND_DATUM_M,
    radius: A320_MAIN_TIRE_RADIUS_M,
    share: A320_MAIN_GEAR_WEIGHT_FRACTION / 4,
    nose: false
  },
  {
    role: "main-right-outer",
    x: A320_MAIN_GEAR_STATION_M,
    y: (A320_MAIN_GEAR_TRACK_M + A320_MAIN_TIRE_CENTRE_SPACING_M) / 2,
    z: A320_GROUND_DATUM_M,
    radius: A320_MAIN_TIRE_RADIUS_M,
    share: A320_MAIN_GEAR_WEIGHT_FRACTION / 4,
    nose: false
  }
] as const;

export interface A320SceneWheelContact {
  role: A320WheelContact["role"];
  x: number;
  y: number;
  z: number;
  radius: number;
}

export function toSceneWheelContact(contact: A320WheelContact): A320SceneWheelContact {
  return {
    role: contact.role,
    x: contact.y,
    y: -contact.z + contact.radius,
    z: -contact.x,
    radius: contact.radius
  };
}

export const A320_GROUND_DATUM_M = 2.9;

export interface A320WheelContact {
  role: "nose" | "main-left-forward" | "main-left-aft" | "main-right-forward" | "main-right-aft";
  /** Body axes: +x forward, +y right, +z down. */
  x: number;
  y: number;
  z: number;
  radius: number;
  share: number;
  nose: boolean;
}

/**
 * Canonical five-wheel contact topology shared by the flight model and the
 * rendered landing gear. z is the contact-point down datum; the scene mapper
 * lifts each visible wheel centre by its tyre radius.
 */
export const A320_WHEEL_CONTACTS: readonly A320WheelContact[] = [
  { role: "nose", x: 12.2, y: 0, z: A320_GROUND_DATUM_M, radius: 0.40, share: 0.12, nose: true },
  { role: "main-left-forward", x: -4.1, y: -5.5, z: A320_GROUND_DATUM_M, radius: 0.52, share: 0.22, nose: false },
  { role: "main-left-aft", x: -5.2, y: -5.5, z: A320_GROUND_DATUM_M, radius: 0.52, share: 0.22, nose: false },
  { role: "main-right-forward", x: -4.1, y: 5.5, z: A320_GROUND_DATUM_M, radius: 0.52, share: 0.22, nose: false },
  { role: "main-right-aft", x: -5.2, y: 5.5, z: A320_GROUND_DATUM_M, radius: 0.52, share: 0.22, nose: false }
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

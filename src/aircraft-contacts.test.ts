import { describe, expect, it } from "vitest";
import {
  A320_GROUND_DATUM_M,
  A320_MAIN_GEAR_STATION_M,
  A320_MAIN_GEAR_TRACK_M,
  A320_MAIN_GEAR_WEIGHT_FRACTION,
  A320_MAIN_TIRE_RADIUS_M,
  A320_NOSE_GEAR_STATION_M,
  A320_NOSE_TIRE_CENTRE_SPACING_M,
  A320_NOSE_TIRE_RADIUS_M,
  A320_WHEELBASE_M,
  A320_WHEEL_CONTACTS,
  toSceneWheelContact
} from "./aircraft-contacts";

describe("A320neo tyre and ground-contact contract", () => {
  it("defines six twin-wheel tricycle-gear contacts with balanced nominal loads", () => {
    expect(A320_WHEEL_CONTACTS).toHaveLength(6);
    expect(A320_WHEEL_CONTACTS.reduce((sum, wheel) => sum + wheel.share, 0)).toBeCloseTo(1, 8);
    expect(A320_WHEEL_CONTACTS.filter(wheel => wheel.nose)).toHaveLength(2);
    expect(A320_WHEEL_CONTACTS.filter(wheel => !wheel.nose)).toHaveLength(4);
    expect(A320_WHEEL_CONTACTS.filter(wheel => !wheel.nose).reduce((sum, wheel) => sum + wheel.share, 0))
      .toBeCloseTo(A320_MAIN_GEAR_WEIGHT_FRACTION, 8);
  });

  it("maps every tyre bottom onto the common runway datum", () => {
    for (const contact of A320_WHEEL_CONTACTS) {
      const scene = toSceneWheelContact(contact);
      expect(scene.y - scene.radius).toBeCloseTo(-A320_GROUND_DATUM_M, 8);
      expect(scene.x).toBe(contact.y);
      expect(scene.z).toBe(-contact.x);
      expect(scene.radius).toBe(contact.radius);
    }
  });

  it("matches Airbus wheelbase and main-gear track dimensions", () => {
    expect(A320_NOSE_GEAR_STATION_M - A320_MAIN_GEAR_STATION_M).toBeCloseTo(A320_WHEELBASE_M, 8);
    const left = A320_WHEEL_CONTACTS.filter(wheel => wheel.role.startsWith("main-left"));
    const right = A320_WHEEL_CONTACTS.filter(wheel => wheel.role.startsWith("main-right"));
    const leftCentre = left.reduce((sum, wheel) => sum + wheel.y, 0) / left.length;
    const rightCentre = right.reduce((sum, wheel) => sum + wheel.y, 0) / right.length;
    expect(rightCentre - leftCentre).toBeCloseTo(A320_MAIN_GEAR_TRACK_M, 8);
    expect(A320_WHEELBASE_M).toBeCloseTo(12.64, 8);
    expect(A320_MAIN_GEAR_TRACK_M).toBeCloseTo(7.59, 8);
  });

  it("keeps twin nose tyres and main tyre pairs symmetric", () => {
    const nose = A320_WHEEL_CONTACTS.filter(wheel => wheel.nose);
    expect(Math.abs(nose[1].y - nose[0].y)).toBeCloseTo(A320_NOSE_TIRE_CENTRE_SPACING_M, 8);
    expect(nose.every(wheel => wheel.radius === A320_NOSE_TIRE_RADIUS_M)).toBe(true);
    expect(A320_WHEEL_CONTACTS.filter(wheel => !wheel.nose).every(wheel => wheel.radius === A320_MAIN_TIRE_RADIUS_M)).toBe(true);
  });
});

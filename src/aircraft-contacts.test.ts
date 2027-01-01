import { describe, expect, it } from "vitest";
import { A320_GROUND_DATUM_M, A320_WHEEL_CONTACTS, toSceneWheelContact } from "./aircraft-contacts";

describe("A320neo tyre and ground-contact contract", () => {
  it("defines the five independently modelled runway tyres and balanced load shares", () => {
    expect(A320_WHEEL_CONTACTS).toHaveLength(5);
    expect(A320_WHEEL_CONTACTS.reduce((sum, wheel) => sum + wheel.share, 0)).toBeCloseTo(1, 8);
    expect(A320_WHEEL_CONTACTS.filter(wheel => wheel.nose)).toHaveLength(1);
  });

  it("maps body-FRD contacts into visible tyre centres on one runway datum", () => {
    for (const contact of A320_WHEEL_CONTACTS) {
      const scene = toSceneWheelContact(contact);
      expect(scene.y - scene.radius).toBeCloseTo(-A320_GROUND_DATUM_M, 8);
      expect(scene.x).toBe(contact.y);
      expect(scene.z).toBe(-contact.x);
      expect(scene.radius).toBe(contact.radius);
    }
  });

  it("keeps the rendered nose and tandem main wheels at the correct longitudinal stations", () => {
    const sceneContacts = A320_WHEEL_CONTACTS.map(toSceneWheelContact);
    expect(sceneContacts[0].z).toBeCloseTo(-12.2, 8);
    expect(sceneContacts.slice(1).map(contact => contact.z)).toEqual([4.1, 5.2, 4.1, 5.2]);
    expect(sceneContacts.slice(1).map(contact => contact.x)).toEqual([-5.5, -5.5, 5.5, 5.5]);
  });
});

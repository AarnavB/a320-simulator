import type * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  A320_FIN_STATIONS,
  A320_FUSELAGE_STATIONS,
  A320_TAILPLANE_STATIONS,
  A320_WING_STATIONS,
  createControlPanelGeometry,
  createFuselageGeometry,
  createFuselagePatchGeometry,
  createLiftingSurfaceGeometry,
  createVerticalControlPanelGeometry,
  createVerticalFinGeometry
} from "./aircraft-geometry";

function expectFiniteGeometry(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute("position");
  expect(position.count).toBeGreaterThan(8);
  for (let i = 0; i < position.count; i++) {
    expect(Number.isFinite(position.getX(i))).toBe(true);
    expect(Number.isFinite(position.getY(i))).toBe(true);
    expect(Number.isFinite(position.getZ(i))).toBe(true);
  }
  expect(geometry.index).not.toBeNull();
  for (const index of geometry.index!.array) expect(index).toBeLessThan(position.count);
  geometry.computeBoundingBox();
  expect(geometry.boundingBox).not.toBeNull();
  expect(geometry.boundingBox!.isEmpty()).toBe(false);
}


describe("parametric A320neo airframe geometry", () => {
  it("builds a closed, finite fuselage loft at the published A320neo length scale", () => {
    const geometry = createFuselageGeometry(A320_FUSELAGE_STATIONS);
    expectFiniteGeometry(geometry);
    expect(geometry.boundingBox!.min.z).toBeCloseTo(-18.785, 2);
    expect(geometry.boundingBox!.max.z).toBeCloseTo(18.785, 2);
    expect(geometry.boundingBox!.max.x - geometry.boundingBox!.min.x).toBeCloseTo(3.95, 1);
  });

  it("builds mirrored lifting surfaces spanning the published 35.8 m wing", () => {
    const left = createLiftingSurfaceGeometry(A320_WING_STATIONS, -1);
    const right = createLiftingSurfaceGeometry(A320_WING_STATIONS, 1);
    expectFiniteGeometry(left);
    expectFiniteGeometry(right);
    expect(left.boundingBox!.min.x).toBeCloseTo(-17.9, 2);
    expect(right.boundingBox!.max.x).toBeCloseTo(17.9, 2);
    expect(left.boundingBox!.max.y).toBeLessThan(3);
  });

  it("keeps the vertical tail within the 11.76 m aircraft height envelope", () => {
    const geometry = createVerticalFinGeometry(A320_FIN_STATIONS);
    expectFiniteGeometry(geometry);
    expect(geometry.boundingBox!.max.y).toBeCloseTo(8.86, 2);
    expect(geometry.boundingBox!.max.y).toBeGreaterThan(8.7);
  });

  it("creates fully indexed horizontal-tail and articulated control-panel meshes", () => {
    const tail = createLiftingSurfaceGeometry(A320_TAILPLANE_STATIONS, 1);
    const flap = createControlPanelGeometry(4.8, 1.6, 1.1, 0.09);
    const rudder = createVerticalControlPanelGeometry(6.2, 1.35, 0.1, 0.95);
    expectFiniteGeometry(tail);
    expectFiniteGeometry(flap);
    expectFiniteGeometry(rudder);
    expect(tail.boundingBox!.max.x).toBeCloseTo(6.25, 2);
    expect(flap.boundingBox!.max.z).toBeCloseTo(1.6, 2);
    expect(rudder.boundingBox!.max.y).toBeCloseTo(6.2, 2);
  });

  it("leaves a genuine windshield aperture in the fuselage loft", () => {
    const solid = createFuselageGeometry(A320_FUSELAGE_STATIONS, 64);
    const glazed = createFuselageGeometry(A320_FUSELAGE_STATIONS, 64, {
      zMin: -15.45, zMax: -14.95, angleMin: 4 * Math.PI / 64, angleMax: 30 * Math.PI / 32
    });
    expectFiniteGeometry(glazed);
    expect(glazed.index!.count).toBeLessThan(solid.index!.count);
    expect(glazed.boundingBox!.min.z).toBeCloseTo(solid.boundingBox!.min.z, 2);
    expect(glazed.boundingBox!.max.z).toBeCloseTo(solid.boundingBox!.max.z, 2);
  });

  it("builds a curved windshield patch from the same cutout grid", () => {
    const cutout = {
      zMin: -15.45,
      zMax: -14.95,
      angleMin: 4 * Math.PI / 64,
      angleMax: 30 * Math.PI / 32
    };
    const patch = createFuselagePatchGeometry(A320_FUSELAGE_STATIONS, cutout, 28, 2, 1.002);
    expectFiniteGeometry(patch);
    expect(patch.boundingBox!.min.z).toBeCloseTo(cutout.zMin, 5);
    expect(patch.boundingBox!.max.z).toBeCloseTo(cutout.zMax, 5);
    expect(patch.getAttribute("position").count).toBe(29 * 3);
  });

  it("rejects degenerate component dimensions", () => {
    expect(() => createControlPanelGeometry(0, 1)).toThrow(RangeError);
    expect(() => createVerticalControlPanelGeometry(1, 0)).toThrow(RangeError);
    expect(() => createVerticalFinGeometry([])).toThrow(RangeError);
  });
});

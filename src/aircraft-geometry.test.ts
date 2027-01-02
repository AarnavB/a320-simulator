import type * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  A320_FIN_STATIONS,
  A320_FUSELAGE_STATIONS,
  A320_DOOR_REFERENCE_STATIONS,
  A320_CARGO_DOOR_DIMENSIONS,
  A320_TAILPLANE_STATIONS,
  A320_WING_STATIONS,
  createControlPanelGeometry,
  createFuselageGeometry,
  createFuselagePatchGeometry,
  createFuselagePaneGeometry,
  createLiftingSurfacePanelGeometry,
  createAxialNacelleGeometry,
  createTurbofanFanBladeGeometry,
  createVerticalFinPanelGeometry,
  createLiftingSurfaceGeometry,
  createVerticalControlPanelGeometry,
  createVerticalFinGeometry,
  verticalSurfacePointAtHeight,
  airfoilUpperSurfaceOffset,
  createRoundedAccessPanelGeometry,
  surfacePointAtSpan
} from "./aircraft-geometry";

function expectFiniteGeometry(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute("position");
  expect(position.count).toBeGreaterThanOrEqual(8);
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


function expectClosedTriangleSurface(geometry: THREE.BufferGeometry): void {
  const positions = geometry.getAttribute("position");
  const index = geometry.index;
  expect(index).not.toBeNull();
  const key = (vertex: number) => [
    Math.round(positions.getX(vertex) * 100000),
    Math.round(positions.getY(vertex) * 100000),
    Math.round(positions.getZ(vertex) * 100000)
  ].join(",");
  const edges = new Map<string, number>();
  const indices = index!.array;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const triangle = [Number(indices[i]), Number(indices[i + 1]), Number(indices[i + 2])];
    for (const [a, b] of [[triangle[0], triangle[1]], [triangle[1], triangle[2]], [triangle[2], triangle[0]]]) {
      const ka = key(a), kb = key(b);
      const edge = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      edges.set(edge, (edges.get(edge) ?? 0) + 1);
    }
  }
  const openOrNonManifold = [...edges.values()].filter(count => count !== 2);
  expect(openOrNonManifold).toEqual([]);
}

describe("parametric A320neo airframe geometry", () => {
  it("uses the published cargo-door clear opening dimensions", () => {
    expect(A320_CARGO_DOOR_DIMENSIONS.forward.width).toBeCloseTo(1.82, 2);
    expect(A320_CARGO_DOOR_DIMENSIONS.forward.height).toBeCloseTo(1.24, 2);
    expect(A320_CARGO_DOOR_DIMENSIONS.aft.width).toBeCloseTo(1.82, 2);
    expect(A320_CARGO_DOOR_DIMENSIONS.aft.height).toBeCloseTo(1.23, 2);
    expect(A320_CARGO_DOOR_DIMENSIONS.bulk.width).toBeCloseTo(0.95, 2);
    expect(A320_CARGO_DOOR_DIMENSIONS.bulk.height).toBeCloseTo(0.77, 2);
  });

  it("places the A320neo passenger, exit and cargo doors at Airbus reference stations", () => {
    expect(A320_DOOR_REFERENCE_STATIONS.forwardPassenger).toBeCloseTo(-13.745, 3);
    expect(A320_DOOR_REFERENCE_STATIONS.forwardCargo).toBeCloseTo(-10.625, 3);
    expect(A320_DOOR_REFERENCE_STATIONS.forwardOverwingExit).toBeCloseTo(-4.355, 3);
    expect(A320_DOOR_REFERENCE_STATIONS.aftOverwingExit).toBeCloseTo(-3.505, 3);
    expect(A320_DOOR_REFERENCE_STATIONS.aftCargo).toBeCloseTo(3.905, 3);
    expect(A320_DOOR_REFERENCE_STATIONS.bulkCargo).toBeCloseTo(7.505, 3);
    expect(A320_DOOR_REFERENCE_STATIONS.aftPassenger).toBeCloseTo(10.745, 3);
  });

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

  it("uses continuous spline station interpolation instead of angular chordwise kinks", () => {
    const station = 8.5;
    const epsilon = 0.001;
    const before = surfacePointAtSpan(A320_WING_STATIONS, station - epsilon);
    const at = surfacePointAtSpan(A320_WING_STATIONS, station);
    const after = surfacePointAtSpan(A320_WING_STATIONS, station + epsilon);
    const leftSweepSlope = (at.leadingZ - before.leadingZ) / epsilon;
    const rightSweepSlope = (after.leadingZ - at.leadingZ) / epsilon;
    expect(Math.abs(leftSweepSlope - rightSweepSlope)).toBeLessThan(0.02);
    expect(airfoilUpperSurfaceOffset(0.7, 3.5)).toBeGreaterThan(0);
  });

  it("creates rounded hard-surface access panels and maps structural surfaces for PBR", () => {
    const door = createRoundedAccessPanelGeometry(0.86, 1.78, 0.026, 0.12);
    const wing = createLiftingSurfaceGeometry(A320_WING_STATIONS, 1, 0.12, 16, 40);
    const fuselage = createFuselageGeometry(A320_FUSELAGE_STATIONS, 64, undefined, 8);
    expectFiniteGeometry(door);
    expect(door.getAttribute("uv")).not.toBeNull();
    expect(wing.getAttribute("uv")).not.toBeNull();
    expect(wing.getAttribute("uv2")).not.toBeNull();
    expect(fuselage.getAttribute("uv")).not.toBeNull();
  });

  it("generates separate curved windshield panes instead of one continuous band", () => {
    const pane = createFuselagePaneGeometry(A320_FUSELAGE_STATIONS, {
      zFront: -17.4,
      zRear: -16.7,
      frontAngleMin: 0.65,
      frontAngleMax: 1.05,
      rearAngleMin: 0.78,
      rearAngleMax: 1.22
    }, 20, 12, 1.01);
    expectFiniteGeometry(pane);
    expect(pane.boundingBox!.max.x).toBeGreaterThan(0);
    expect(pane.getAttribute("uv")).not.toBeNull();
    const position = pane.getAttribute("position");
    const paneRowAngularSpan = (row: number): number => {
      const first = row * 13;
      const last = first + 12;
      const firstAngle = Math.atan2(position.getY(first), position.getX(first));
      const lastAngle = Math.atan2(position.getY(last), position.getX(last));
      return Math.abs(lastAngle - firstAngle);
    };
    expect(paneRowAngularSpan(0)).toBeLessThan(paneRowAngularSpan(10));
  });

  it("makes control panels conform exactly to the parent airfoil upper surface", () => {
    const panel = createLiftingSurfacePanelGeometry(A320_WING_STATIONS, 3.2, 8.5, 0.38, 0.58);
    expectFiniteGeometry(panel);
    const position = panel.getAttribute("position");
    const topVertex = position.getY(18 * 29 + 14);
    expect(Math.abs(topVertex)).toBeLessThan(0.15);
    expect(panel.boundingBox!.max.z).toBeGreaterThan(panel.boundingBox!.min.z);
    expectClosedTriangleSurface(panel);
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

  it("builds a hollow, manifold nacelle with open inlet and exhaust passages", () => {
    const nacelle = createAxialNacelleGeometry([
      { z: -2.55, outerRadiusX: 1.30, outerRadiusY: 1.26, innerRadiusX: 1.12, innerRadiusY: 1.08 },
      { z: -1.20, outerRadiusX: 1.28, outerRadiusY: 1.24, innerRadiusX: 1.10, innerRadiusY: 1.06 },
      { z: 1.20, outerRadiusX: 1.24, outerRadiusY: 1.20, innerRadiusX: 0.92, innerRadiusY: 0.90 },
      { z: 2.55, outerRadiusX: 1.02, outerRadiusY: 0.99, innerRadiusX: 0.70, innerRadiusY: 0.68 }
    ], 48);
    expectFiniteGeometry(nacelle);
    expectClosedTriangleSurface(nacelle);
    expect(nacelle.boundingBox!.max.x).toBeCloseTo(1.30, 2);
    expect(nacelle.boundingBox!.min.z).toBeCloseTo(-2.55, 3);
    expect(nacelle.boundingBox!.max.z).toBeCloseTo(2.55, 3);
  });

  it("interpolates vertical fin station sweeps continuously", () => {
    const before = verticalSurfacePointAtHeight(A320_FIN_STATIONS, 4.0 - 0.001);
    const at = verticalSurfacePointAtHeight(A320_FIN_STATIONS, 4.0);
    const after = verticalSurfacePointAtHeight(A320_FIN_STATIONS, 4.0 + 0.001);
    const a = (at.leadingZ - before.leadingZ) / 0.001;
    const b = (after.leadingZ - at.leadingZ) / 0.001;
    expect(Math.abs(a - b)).toBeLessThan(0.02);
  });

  it("creates swept, cambered fan blades and conformal fin rudder panels", () => {
    const blade = createTurbofanFanBladeGeometry();
    const rudder = createVerticalFinPanelGeometry(A320_FIN_STATIONS, 2.0, 8.5, 0.72, 0.985);
    expectFiniteGeometry(blade);
    expectFiniteGeometry(rudder);
    expectClosedTriangleSurface(blade);
    expectClosedTriangleSurface(rudder);
    expect(rudder.boundingBox!.max.y).toBeGreaterThan(3.0);
    expect(rudder.boundingBox!.max.z).toBeGreaterThan(rudder.boundingBox!.min.z);
  });

  it("cuts a complete cockpit windshield aperture through the forward pressure shell", () => {
    const cutout = { zMin: -16.76, zMax: -15.14, angleMin: 0.13, angleMax: 3.01 };
    const solid = createFuselageGeometry(A320_FUSELAGE_STATIONS, 128, undefined, 16);
    const glazed = createFuselageGeometry(A320_FUSELAGE_STATIONS, 128, cutout, 16);
    expectFiniteGeometry(glazed);
    expect(glazed.index!.count).toBeLessThan(solid.index!.count);
    expect(solid.index!.count - glazed.index!.count).toBeGreaterThan(1500);
    expect(glazed.boundingBox!.min.z).toBeCloseTo(solid.boundingBox!.min.z, 2);
    expect(glazed.boundingBox!.max.z).toBeCloseTo(solid.boundingBox!.max.z, 2);
  });

  it("welds structural lofts and lifting surfaces into closed two-manifold triangle shells", () => {
    const solids = [
      createFuselageGeometry(A320_FUSELAGE_STATIONS, 64),
      createLiftingSurfaceGeometry(A320_WING_STATIONS, -1),
      createLiftingSurfaceGeometry(A320_WING_STATIONS, 1),
      createLiftingSurfaceGeometry(A320_TAILPLANE_STATIONS, -1),
      createLiftingSurfaceGeometry(A320_TAILPLANE_STATIONS, 1),
      createVerticalFinGeometry(A320_FIN_STATIONS),
      createControlPanelGeometry(4.8, 1.6, 1.1, 0.09),
      createVerticalControlPanelGeometry(6.2, 1.35, 0.1, 0.95)
    ];
    for (const geometry of solids) {
      expectFiniteGeometry(geometry);
      expectClosedTriangleSurface(geometry);
    }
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

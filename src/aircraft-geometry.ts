import * as THREE from "three";

export interface FuselageStation {
  z: number;
  radiusX: number;
  radiusY: number;
  centreY?: number;
}

export interface FuselageCutout {
  zMin: number;
  zMax: number;
  angleMin: number;
  angleMax: number;
}

export interface LiftingSurfaceStation {
  span: number;
  chord: number;
  leadingZ: number;
  baseY: number;
}

export interface VerticalSurfaceStation {
  height: number;
  chord: number;
  leadingZ: number;
  centreX?: number;
}

export interface SurfacePoint {
  chord: number;
  leadingZ: number;
  baseY: number;
}

export const A320_FUSELAGE_STATIONS: FuselageStation[] = [
  { z: -18.785, radiusX: 0.015, radiusY: 0.015 },
  { z: -18.25, radiusX: 0.48, radiusY: 0.47, centreY: 0.02 },
  { z: -17.30, radiusX: 1.08, radiusY: 1.02, centreY: 0.02 },
  { z: -15.85, radiusX: 1.58, radiusY: 1.48, centreY: 0.02 },
  { z: -15.45, radiusX: 1.66, radiusY: 1.56, centreY: 0.02 },
  { z: -15.20, radiusX: 1.71, radiusY: 1.61, centreY: 0.02 },
  { z: -14.95, radiusX: 1.76, radiusY: 1.66, centreY: 0.02 },
  { z: -13.80, radiusX: 1.88, radiusY: 1.82 },

  { z: -10.0, radiusX: 1.975, radiusY: 1.94 },
  { z: -5.0, radiusX: 1.975, radiusY: 1.975 },
  { z: 5.0, radiusX: 1.975, radiusY: 1.975 },
  { z: 11.8, radiusX: 1.96, radiusY: 1.91 },
  { z: 14.3, radiusX: 1.78, radiusY: 1.72 },
  { z: 16.1, radiusX: 1.30, radiusY: 1.22 },
  { z: 17.45, radiusX: 0.72, radiusY: 0.68 },
  { z: 18.35, radiusX: 0.25, radiusY: 0.24 },
  { z: 18.785, radiusX: 0.015, radiusY: 0.015 }
];

export const A320_WING_STATIONS: LiftingSurfaceStation[] = [
  { span: 1.85, chord: 6.15, leadingZ: -5.35, baseY: -0.28 },
  { span: 3.2, chord: 5.82, leadingZ: -5.05, baseY: -0.18 },
  { span: 5.5, chord: 5.18, leadingZ: -4.45, baseY: -0.04 },
  { span: 8.5, chord: 4.34, leadingZ: -3.55, baseY: 0.18 },
  { span: 11.7, chord: 3.42, leadingZ: -2.35, baseY: 0.42 },
  { span: 14.6, chord: 2.38, leadingZ: -0.95, baseY: 0.70 },
  { span: 17.9, chord: 1.42, leadingZ: 0.20, baseY: 1.00 }
];

export const A320_TAILPLANE_STATIONS: LiftingSurfaceStation[] = [
  { span: 0.5, chord: 3.05, leadingZ: 12.45, baseY: 1.05 },
  { span: 1.9, chord: 2.82, leadingZ: 12.78, baseY: 1.10 },
  { span: 3.8, chord: 2.30, leadingZ: 13.40, baseY: 1.22 },
  { span: 5.8, chord: 1.52, leadingZ: 14.30, baseY: 1.36 },
  { span: 6.25, chord: 1.32, leadingZ: 14.58, baseY: 1.42 }
];

export const A320_FIN_STATIONS: VerticalSurfaceStation[] = [
  // The buried fin root begins inside the fuselage so the visible fin emerges
  // continuously from the dorsal fuselage fairing.
  { height: 0.82, chord: 6.10, leadingZ: 9.92 },
  { height: 1.75, chord: 5.95, leadingZ: 10.15 },
  { height: 3.2, chord: 5.45, leadingZ: 10.55 },
  { height: 5.4, chord: 4.45, leadingZ: 11.35 },
  { height: 7.15, chord: 3.05, leadingZ: 12.65 },
  { height: 8.86, chord: 1.55, leadingZ: 14.20 }
];

function addQuad(
  positions: number[],
  indices: number[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3
): void {
  const base = positions.length / 3;
  positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
  indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function finishGeometry(positions: number[], indices: number[]): THREE.BufferGeometry {
  // Weld geometrically coincident vertices from adjoining loft cells and
  // closure faces. This turns each airframe component into a connected
  // indexed triangle surface rather than a stack of coincident open patches.
  const weldedPositions: number[] = [];
  const remap = new Uint32Array(positions.length / 3);
  const vertexByKey = new Map<string, number>();
  for (let source = 0; source < positions.length / 3; source++) {
    const x = positions[source * 3];
    const y = positions[source * 3 + 1];
    const z = positions[source * 3 + 2];
    const key = `${Math.round(x * 100000)},${Math.round(y * 100000)},${Math.round(z * 100000)}`;
    let target = vertexByKey.get(key);
    if (target === undefined) {
      target = weldedPositions.length / 3;
      vertexByKey.set(key, target);
      weldedPositions.push(x, y, z);
    }
    remap[source] = target;
  }

  const weldedIndices: number[] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = remap[indices[i]];
    const b = remap[indices[i + 1]];
    const c = remap[indices[i + 2]];
    if (a === b || b === c || c === a) continue;
    weldedIndices.push(a, b, c);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(weldedPositions, 3));
  geometry.setIndex(weldedIndices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Watertight, smooth elliptical loft from nose tip to tail cone. */
export function createFuselageGeometry(
  stations: readonly FuselageStation[] = A320_FUSELAGE_STATIONS,
  radialSegments = 48,
  cutout?: FuselageCutout
): THREE.BufferGeometry {
  if (stations.length < 3 || radialSegments < 12) throw new RangeError("Fuselage loft needs at least three stations and twelve radial segments.");
  const positions: number[] = [];
  const indices: number[] = [];
  const rings = stations.length;
  for (const station of stations) {
    for (let radial = 0; radial < radialSegments; radial++) {
      const angle = radial / radialSegments * Math.PI * 2;
      positions.push(
        Math.cos(angle) * station.radiusX,
        (station.centreY ?? 0) + Math.sin(angle) * station.radiusY,
        station.z
      );
    }
  }
  for (let ring = 0; ring < rings - 1; ring++) {
    const faceCentreZ = (stations[ring].z + stations[ring + 1].z) * 0.5;
    for (let radial = 0; radial < radialSegments; radial++) {
      const next = (radial + 1) % radialSegments;
      const angle = (radial + 0.5) / radialSegments * Math.PI * 2;
      const inCutout = cutout !== undefined &&
        faceCentreZ >= cutout.zMin && faceCentreZ <= cutout.zMax &&
        angle >= cutout.angleMin && angle <= cutout.angleMax;
      if (inCutout) continue;
      const a = ring * radialSegments + radial;
      const b = ring * radialSegments + next;
      const c = (ring + 1) * radialSegments + radial;
      const d = (ring + 1) * radialSegments + next;
      indices.push(a, b, c, b, d, c);
    }
  }
  // Close both ends with small radial caps; tip rings remain non-degenerate for
  // stable normals and robust mesh queries.
  const frontCentre = positions.length / 3;
  positions.push(0, stations[0].centreY ?? 0, stations[0].z);
  const rearCentre = positions.length / 3;
  positions.push(0, stations[rings - 1].centreY ?? 0, stations[rings - 1].z);
  const lastRing = (rings - 1) * radialSegments;
  for (let radial = 0; radial < radialSegments; radial++) {
    const next = (radial + 1) % radialSegments;
    indices.push(frontCentre, next, radial);
    indices.push(rearCentre, lastRing + radial, lastRing + next);
  }
  return finishGeometry(positions, indices);
}

/**
 * Curved glazed panel matching a fuselage loft cutout. The patch is offset a
 * few millimetres beyond the skin to avoid z-fighting while preserving the
 * exact cross-section curvature of the underlying body.
 */
export function fuselageSurfacePointAt(
  stations: readonly FuselageStation[],
  z: number,
  angle: number,
  surfaceScale = 1
): THREE.Vector3 {
  if (stations.length < 2 || surfaceScale <= 0) throw new RangeError("Invalid fuselage surface query.");
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i], b = stations[i + 1];
    if (z < a.z || z > b.z) continue;
    const t = (z - a.z) / Math.max(1e-8, b.z - a.z);
    const radiusX = THREE.MathUtils.lerp(a.radiusX, b.radiusX, t) * surfaceScale;
    const radiusY = THREE.MathUtils.lerp(a.radiusY, b.radiusY, t) * surfaceScale;
    const centreY = THREE.MathUtils.lerp(a.centreY ?? 0, b.centreY ?? 0, t);
    return new THREE.Vector3(Math.cos(angle) * radiusX, centreY + Math.sin(angle) * radiusY, z);
  }
  throw new RangeError("Fuselage surface query lies outside the supplied loft stations.");
}

export function createFuselagePatchGeometry(
  stations: readonly FuselageStation[],
  cutout: FuselageCutout,
  circumferentialSegments = 40,
  longitudinalSegments = 8,
  surfaceScale = 1.004
): THREE.BufferGeometry {
  if (stations.length < 2 || cutout.zMin >= cutout.zMax ||
      cutout.angleMin >= cutout.angleMax ||
      circumferentialSegments < 8 || longitudinalSegments < 1 ||
      surfaceScale < 1) {
    throw new RangeError("Invalid fuselage patch topology.");
  }

  const rows = longitudinalSegments + 1;
  const columns = circumferentialSegments + 1;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row < rows; row++) {
    const z = THREE.MathUtils.lerp(cutout.zMin, cutout.zMax, row / longitudinalSegments);
    for (let column = 0; column < columns; column++) {
      const angle = THREE.MathUtils.lerp(cutout.angleMin, cutout.angleMax, column / circumferentialSegments);
      const point = fuselageSurfacePointAt(stations, z, angle, surfaceScale);
      positions.push(point.x, point.y, point.z);
    }
  }
  for (let row = 0; row < longitudinalSegments; row++) {
    for (let column = 0; column < circumferentialSegments; column++) {
      const a = row * columns + column;
      const b = a + 1;
      const c = a + columns;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  return finishGeometry(positions, indices);
}

function airfoilThickness(x: number, chord: number, thicknessRatio: number): number {
  const u = THREE.MathUtils.clamp(x, 0, 1);
  const profile = 5 * thicknessRatio * (
    0.2969 * Math.sqrt(u) - 0.1260 * u - 0.3516 * u * u +
    0.2843 * u * u * u - 0.1015 * u * u * u * u
  );
  return Math.max(0.001, profile * chord);
}

function airfoilCamber(x: number, chord: number): number {
  const m = 0.02;
  const p = 0.4;
  const u = THREE.MathUtils.clamp(x, 0, 1);
  const camber = u < p
    ? (m / (p * p)) * (2 * p * u - u * u)
    : (m / ((1 - p) * (1 - p))) * ((1 - 2 * p) + 2 * p * u - u * u);
  return camber * chord;
}

export function surfacePointAtSpan(
  stations: readonly LiftingSurfaceStation[],
  span: number
): SurfacePoint {
  if (stations.length < 2) throw new RangeError("A lifting surface needs at least two span stations.");
  const s = THREE.MathUtils.clamp(span, stations[0].span, stations[stations.length - 1].span);
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i], b = stations[i + 1];
    if (s <= b.span) {
      const t = (s - a.span) / Math.max(1e-6, b.span - a.span);
      return {
        chord: THREE.MathUtils.lerp(a.chord, b.chord, t),
        leadingZ: THREE.MathUtils.lerp(a.leadingZ, b.leadingZ, t),
        baseY: THREE.MathUtils.lerp(a.baseY, b.baseY, t)
      };
    }
  }
  const last = stations[stations.length - 1];
  return { chord: last.chord, leadingZ: last.leadingZ, baseY: last.baseY };
}

/** Closed airfoil shell; x is span, z is chord (positive aft), y is vertical. */
export function createLiftingSurfaceGeometry(
  stations: readonly LiftingSurfaceStation[],
  side: -1 | 1,
  thicknessRatio = 0.12,
  spanSubdivisions = 4,
  chordSubdivisions = 20
): THREE.BufferGeometry {
  if (stations.length < 2 || spanSubdivisions < 1 || chordSubdivisions < 4) {
    throw new RangeError("Invalid lifting-surface topology.");
  }
  const positions: number[] = [];
  const indices: number[] = [];
  const spanStart = stations[0].span;
  const spanEnd = stations[stations.length - 1].span;
  const spanSamples = Math.max(stations.length - 1, spanSubdivisions * (stations.length - 1));
  const cols = chordSubdivisions + 1;
  const rows = spanSamples + 1;
  const topBase = 0;
  const bottomBase = rows * cols;

  for (let row = 0; row < rows; row++) {
    const span = THREE.MathUtils.lerp(spanStart, spanEnd, row / spanSamples);
    const section = surfacePointAtSpan(stations, span);
    for (let col = 0; col < cols; col++) {
      const fraction = col / chordSubdivisions;
      const thickness = airfoilThickness(fraction, section.chord, thicknessRatio);
      const camber = airfoilCamber(fraction, section.chord);
      const x = side * span;
      const z = section.leadingZ + section.chord * fraction;
      const y = section.baseY + camber;
      positions.push(x, y + thickness, z);
    }
  }
  for (let row = 0; row < rows; row++) {
    const span = THREE.MathUtils.lerp(spanStart, spanEnd, row / spanSamples);
    const section = surfacePointAtSpan(stations, span);
    for (let col = 0; col < cols; col++) {
      const fraction = col / chordSubdivisions;
      const thickness = airfoilThickness(fraction, section.chord, thicknessRatio);
      const camber = airfoilCamber(fraction, section.chord);
      const x = side * span;
      const z = section.leadingZ + section.chord * fraction;
      const y = section.baseY + camber;
      positions.push(x, y - thickness, z);
    }
  }

  const topIndex = (row: number, col: number) => topBase + row * cols + col;
  const bottomIndex = (row: number, col: number) => bottomBase + row * cols + col;
  for (let row = 0; row < spanSamples; row++) {
    for (let col = 0; col < chordSubdivisions; col++) {
      const a = topIndex(row, col), b = topIndex(row, col + 1);
      const c = topIndex(row + 1, col), d = topIndex(row + 1, col + 1);
      const ba = bottomIndex(row, col), bb = bottomIndex(row, col + 1);
      const bc = bottomIndex(row + 1, col), bd = bottomIndex(row + 1, col + 1);
      if (side > 0) indices.push(a, b, c, b, d, c, ba, bc, bb, bb, bc, bd);
      else indices.push(a, c, b, b, c, d, ba, bb, bc, bb, bd, bc);
    }
  }

  // Leading/trailing edges and root/tip close the upper and lower skins.
  for (let row = 0; row < spanSamples; row++) {
    addQuad(
      positions, indices,
      new THREE.Vector3(positions[topIndex(row, 0) * 3], positions[topIndex(row, 0) * 3 + 1], positions[topIndex(row, 0) * 3 + 2]),
      new THREE.Vector3(positions[bottomIndex(row, 0) * 3], positions[bottomIndex(row, 0) * 3 + 1], positions[bottomIndex(row, 0) * 3 + 2]),
      new THREE.Vector3(positions[bottomIndex(row + 1, 0) * 3], positions[bottomIndex(row + 1, 0) * 3 + 1], positions[bottomIndex(row + 1, 0) * 3 + 2]),
      new THREE.Vector3(positions[topIndex(row + 1, 0) * 3], positions[topIndex(row + 1, 0) * 3 + 1], positions[topIndex(row + 1, 0) * 3 + 2])
    );
    addQuad(
      positions, indices,
      new THREE.Vector3(positions[topIndex(row, chordSubdivisions) * 3], positions[topIndex(row, chordSubdivisions) * 3 + 1], positions[topIndex(row, chordSubdivisions) * 3 + 2]),
      new THREE.Vector3(positions[topIndex(row + 1, chordSubdivisions) * 3], positions[topIndex(row + 1, chordSubdivisions) * 3 + 1], positions[topIndex(row + 1, chordSubdivisions) * 3 + 2]),
      new THREE.Vector3(positions[bottomIndex(row + 1, chordSubdivisions) * 3], positions[bottomIndex(row + 1, chordSubdivisions) * 3 + 1], positions[bottomIndex(row + 1, chordSubdivisions) * 3 + 2]),
      new THREE.Vector3(positions[bottomIndex(row, chordSubdivisions) * 3], positions[bottomIndex(row, chordSubdivisions) * 3 + 1], positions[bottomIndex(row, chordSubdivisions) * 3 + 2])
    );
  }
  for (const row of [0, spanSamples]) {
    for (let col = 0; col < chordSubdivisions; col++) {
      const a = topIndex(row, col), b = topIndex(row, col + 1);
      const c = bottomIndex(row, col + 1), d = bottomIndex(row, col);
      addQuad(
        positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2])
      );
    }
  }
  return finishGeometry(positions, indices);
}

/** Closed vertical fin shell; height is deliberately independent of chord. */
export function createVerticalFinGeometry(
  stations: readonly VerticalSurfaceStation[],
  thicknessRatio = 0.10,
  heightSubdivisions = 12,
  chordSubdivisions = 18
): THREE.BufferGeometry {
  if (stations.length < 2 || heightSubdivisions < 1 || chordSubdivisions < 4) {
    throw new RangeError("Invalid vertical-fin topology.");
  }
  const positions: number[] = [];
  const indices: number[] = [];
  const rows = heightSubdivisions * (stations.length - 1) + 1;
  const cols = chordSubdivisions + 1;
  const topBase = 0, bottomBase = rows * cols;
  const interpolate = (height: number): VerticalSurfaceStation => {
    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i], b = stations[i + 1];
      if (height <= b.height) {
        const t = (height - a.height) / (b.height - a.height);
        return {
          height,
          chord: THREE.MathUtils.lerp(a.chord, b.chord, t),
          leadingZ: THREE.MathUtils.lerp(a.leadingZ, b.leadingZ, t),
          centreX: THREE.MathUtils.lerp(a.centreX ?? 0, b.centreX ?? 0, t)
        };
      }
    }
    return stations[stations.length - 1];
  };
  for (let row = 0; row < rows; row++) {
    const h = THREE.MathUtils.lerp(stations[0].height, stations[stations.length - 1].height, row / (rows - 1));
    const section = interpolate(h);
    for (let col = 0; col < cols; col++) {
      const fraction = col / chordSubdivisions;
      const halfThickness = airfoilThickness(fraction, section.chord, thicknessRatio);
      positions.push((section.centreX ?? 0) + halfThickness, h, section.leadingZ + section.chord * fraction);
    }
  }
  for (let row = 0; row < rows; row++) {
    const h = THREE.MathUtils.lerp(stations[0].height, stations[stations.length - 1].height, row / (rows - 1));
    const section = interpolate(h);
    for (let col = 0; col < cols; col++) {
      const fraction = col / chordSubdivisions;
      const halfThickness = airfoilThickness(fraction, section.chord, thicknessRatio);
      positions.push((section.centreX ?? 0) - halfThickness, h, section.leadingZ + section.chord * fraction);
    }
  }
  const topIndex = (r: number, c: number) => topBase + r * cols + c;
  const bottomIndex = (r: number, c: number) => bottomBase + r * cols + c;
  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < chordSubdivisions; col++) {
      const a = topIndex(row, col), b = topIndex(row, col + 1);
      const c = topIndex(row + 1, col), d = topIndex(row + 1, col + 1);
      const ba = bottomIndex(row, col), bb = bottomIndex(row, col + 1);
      const bc = bottomIndex(row + 1, col), bd = bottomIndex(row + 1, col + 1);
      indices.push(a, b, c, b, d, c, ba, bc, bb, bb, bc, bd);
    }
  }
  for (let row = 0; row < rows - 1; row++) {
    for (const col of [0, chordSubdivisions]) {
      const a = topIndex(row, col), b = bottomIndex(row, col);
      const c = bottomIndex(row + 1, col), d = topIndex(row + 1, col);
      addQuad(
        positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2])
      );
    }
  }
  for (const row of [0, rows - 1]) {
    for (let col = 0; col < chordSubdivisions; col++) {
      const a = topIndex(row, col), b = topIndex(row, col + 1);
      const c = bottomIndex(row, col + 1), d = bottomIndex(row, col);
      addQuad(
        positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2])
      );
    }
  }
  return finishGeometry(positions, indices);
}

/** Closed trapezoidal control panel, with its leading hinge at z=0. */
export function createControlPanelGeometry(
  spanLength: number,
  rootChord: number,
  tipChord = rootChord,
  thickness = 0.085
): THREE.BufferGeometry {
  if (spanLength <= 0 || rootChord <= 0 || tipChord <= 0 || thickness <= 0) {
    throw new RangeError("Control panel dimensions must be positive.");
  }
  const half = spanLength * 0.5;
  const positions: number[] = [];
  const indices: number[] = [];
  const corners = [
    new THREE.Vector3(-half, thickness * 0.5, 0),
    new THREE.Vector3(half, thickness * 0.5, 0),
    new THREE.Vector3(half, thickness * 0.5, tipChord),
    new THREE.Vector3(-half, thickness * 0.5, rootChord),
    new THREE.Vector3(-half, -thickness * 0.5, 0),
    new THREE.Vector3(half, -thickness * 0.5, 0),
    new THREE.Vector3(half, -thickness * 0.5, tipChord),
    new THREE.Vector3(-half, -thickness * 0.5, rootChord)
  ];
  const faces: Array<[number, number, number, number]> = [
    [0, 1, 2, 3], [7, 6, 5, 4], [0, 4, 5, 1],
    [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]
  ];
  for (const [a, b, c, d] of faces) addQuad(positions, indices, corners[a], corners[b], corners[c], corners[d]);
  return finishGeometry(positions, indices);
}

/** Closed rudder/elevator panel with vertical span and an aft chord. */
export function createVerticalControlPanelGeometry(
  height: number,
  chord: number,
  thickness = 0.09,
  tipChord = chord * 0.84
): THREE.BufferGeometry {
  if (height <= 0 || chord <= 0 || tipChord <= 0 || thickness <= 0) {
    throw new RangeError("Vertical control panel dimensions must be positive.");
  }
  const positions: number[] = [];
  const indices: number[] = [];
  const corners = [
    new THREE.Vector3(-thickness * 0.5, 0, 0),
    new THREE.Vector3(thickness * 0.5, 0, 0),
    new THREE.Vector3(thickness * 0.5, height, 0),
    new THREE.Vector3(-thickness * 0.5, height, 0),
    new THREE.Vector3(-thickness * 0.5, 0, chord),
    new THREE.Vector3(thickness * 0.5, 0, chord),
    new THREE.Vector3(thickness * 0.5, height, tipChord),
    new THREE.Vector3(-thickness * 0.5, height, tipChord)
  ];
  const faces: Array<[number, number, number, number]> = [
    [0, 1, 2, 3], [7, 6, 5, 4], [0, 4, 5, 1],
    [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]
  ];
  for (const [a, b, c, d] of faces) addQuad(positions, indices, corners[a], corners[b], corners[c], corners[d]);
  return finishGeometry(positions, indices);
}

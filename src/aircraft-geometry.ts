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
  // Rounded radome nose: finite tip radius avoids a needle-like cone.
  { z: -18.785, radiusX: 0.10, radiusY: 0.095, centreY: 0.02 },
  { z: -18.66, radiusX: 0.22, radiusY: 0.21, centreY: 0.02 },
  { z: -18.25, radiusX: 0.52, radiusY: 0.49, centreY: 0.02 },
  { z: -17.82, radiusX: 0.82, radiusY: 0.78, centreY: 0.02 },
  { z: -17.30, radiusX: 1.12, radiusY: 1.06, centreY: 0.02 },
  { z: -16.78, radiusX: 1.36, radiusY: 1.29, centreY: 0.02 },
  { z: -16.28, radiusX: 1.53, radiusY: 1.44, centreY: 0.02 },
  { z: -15.85, radiusX: 1.62, radiusY: 1.52, centreY: 0.02 },
  { z: -15.45, radiusX: 1.69, radiusY: 1.59, centreY: 0.02 },
  { z: -15.20, radiusX: 1.74, radiusY: 1.64, centreY: 0.02 },
  { z: -14.95, radiusX: 1.78, radiusY: 1.67, centreY: 0.02 },
  { z: -13.80, radiusX: 1.88, radiusY: 1.82 },

  { z: -10.0, radiusX: 1.975, radiusY: 1.94 },
  { z: -5.0, radiusX: 1.975, radiusY: 1.975 },
  { z: 5.0, radiusX: 1.975, radiusY: 1.975 },
  { z: 11.8, radiusX: 1.96, radiusY: 1.91 },
  { z: 13.0, radiusX: 1.88, radiusY: 1.82 },
  { z: 14.0, radiusX: 1.72, radiusY: 1.66 },
  { z: 15.0, radiusX: 1.48, radiusY: 1.42 },
  { z: 15.9, radiusX: 1.18, radiusY: 1.13 },
  { z: 16.8, radiusX: 0.82, radiusY: 0.78 },
  { z: 17.55, radiusX: 0.55, radiusY: 0.52 },
  { z: 18.20, radiusX: 0.34, radiusY: 0.32 },
  { z: 18.58, radiusX: 0.28, radiusY: 0.27 },
  { z: 18.785, radiusX: 0.26, radiusY: 0.25 }
];

export const A320_DOOR_REFERENCE_STATIONS = {
  forwardPassenger: A320_FUSELAGE_STATIONS[0].z + 5.04,
  forwardCargo: A320_FUSELAGE_STATIONS[0].z + 8.16,
  forwardOverwingExit: A320_FUSELAGE_STATIONS[0].z + 14.43,
  aftOverwingExit: A320_FUSELAGE_STATIONS[0].z + 15.28,
  aftCargo: A320_FUSELAGE_STATIONS[0].z + 22.69,
  bulkCargo: A320_FUSELAGE_STATIONS[0].z + 26.29,
  aftPassenger: A320_FUSELAGE_STATIONS[0].z + 29.53
} as const;

/** Airbus planning/clear-opening dimensions in metres (width × height). */
export const A320_CARGO_DOOR_DIMENSIONS = {
  forward: { width: 1.82, height: 1.24 },
  aft: { width: 1.82, height: 1.23 },
  bulk: { width: 0.95, height: 0.77 }
} as const;

export const A320_WING_STATIONS: LiftingSurfaceStation[] = [
  { span: 1.85, chord: 6.15, leadingZ: -5.35, baseY: -0.28 },
  { span: 3.2, chord: 5.82, leadingZ: -4.66, baseY: -0.18 },
  { span: 5.5, chord: 5.18, leadingZ: -3.49, baseY: -0.04 },
  { span: 8.5, chord: 4.34, leadingZ: -1.97, baseY: 0.18 },
  { span: 11.7, chord: 3.42, leadingZ: -0.34, baseY: 0.42 },
  { span: 14.6, chord: 2.38, leadingZ: 1.14, baseY: 0.70 },
  { span: 17.9, chord: 1.42, leadingZ: 2.82, baseY: 1.00 }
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

type UvProjection = "auto" | "cylindrical-z" | "span-x" | "vertical-y";

function finishGeometry(
  positions: number[],
  indices: number[],
  projection: UvProjection = "auto"
): THREE.BufferGeometry {
  // Weld the shell, then provide UV and UV2 channels so the PBR maps are active.
  const weldedPositions: number[] = [];
  const remap = new Uint32Array(positions.length / 3);
  const vertexByKey = new Map<string, number>();
  for (let source = 0; source < positions.length / 3; source++) {
    const x = positions[source * 3], y = positions[source * 3 + 1], z = positions[source * 3 + 2];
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
    const a = remap[indices[i]], b = remap[indices[i + 1]], c = remap[indices[i + 2]];
    if (a === b || b === c || c === a) continue;
    weldedIndices.push(a, b, c);
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < weldedPositions.length; i += 3) {
    minX = Math.min(minX, weldedPositions[i]); maxX = Math.max(maxX, weldedPositions[i]);
    minY = Math.min(minY, weldedPositions[i + 1]); maxY = Math.max(maxY, weldedPositions[i + 1]);
    minZ = Math.min(minZ, weldedPositions[i + 2]); maxZ = Math.max(maxZ, weldedPositions[i + 2]);
  }
  const ex = Math.max(1e-6, maxX - minX), ey = Math.max(1e-6, maxY - minY), ez = Math.max(1e-6, maxZ - minZ);
  if (projection === "auto") {
    if (ez > ex * 1.7 && ez > ey * 1.7) projection = "cylindrical-z";
    else if (ey > ex * 1.2 && ey > ez * 1.2) projection = "vertical-y";
    else projection = "span-x";
  }

  const uvs: number[] = [];
  for (let i = 0; i < weldedPositions.length; i += 3) {
    const x = weldedPositions[i], y = weldedPositions[i + 1], z = weldedPositions[i + 2];
    if (projection === "cylindrical-z") {
      const angle = (Math.atan2(y, x) + Math.PI * 2) % (Math.PI * 2);
      uvs.push((z - minZ) / ez, angle / (Math.PI * 2));
    } else if (projection === "vertical-y") {
      uvs.push((z - minZ) / ez, (y - minY) / ey);
    } else {
      uvs.push((z - minZ) / ez, (x - minX) / ex);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(weldedPositions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("uv2", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(weldedIndices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Shape-preserving cubic Hermite interpolation across design stations. */
function monotoneCubic(x: readonly number[], y: readonly number[], value: number): number {
  if (x.length !== y.length || x.length < 2) throw new RangeError("Interpolation needs matching station arrays.");
  if (value <= x[0]) return y[0];
  if (value >= x[x.length - 1]) return y[y.length - 1];
  const h: number[] = [], delta: number[] = [];
  for (let i = 0; i < x.length - 1; i++) {
    h[i] = Math.max(1e-8, x[i + 1] - x[i]);
    delta[i] = (y[i + 1] - y[i]) / h[i];
  }
  const tangent = new Array<number>(x.length).fill(0);
  const endpoint = (h0: number, h1: number, d0: number, d1: number): number => {
    let slope = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
    if (Math.sign(slope) !== Math.sign(d0)) return 0;
    if (Math.sign(d0) !== Math.sign(d1) && Math.abs(slope) > Math.abs(3 * d0)) slope = 3 * d0;
    return slope;
  };
  tangent[0] = endpoint(h[0], h[1] ?? h[0], delta[0], delta[1] ?? delta[0]);
  tangent[x.length - 1] = endpoint(
    h[h.length - 1], h[h.length - 2] ?? h[h.length - 1],
    delta[delta.length - 1], delta[delta.length - 2] ?? delta[delta.length - 1]
  );
  for (let i = 1; i < x.length - 1; i++) {
    const before = delta[i - 1], after = delta[i];
    if (before === 0 || after === 0 || Math.sign(before) !== Math.sign(after)) tangent[i] = 0;
    else {
      const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
      tangent[i] = (w1 + w2) / (w1 / before + w2 / after);
    }
  }
  let segment = 0;
  while (segment < x.length - 2 && value > x[segment + 1]) segment++;
  const t = (value - x[segment]) / h[segment], t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y[segment] +
    (t3 - 2 * t2 + t) * h[segment] * tangent[segment] +
    (-2 * t3 + 3 * t2) * y[segment + 1] +
    (t3 - t2) * h[segment] * tangent[segment + 1];
}

function interpolateFuselage(stations: readonly FuselageStation[], z: number): FuselageStation {
  const zValues = stations.map(station => station.z);
  return {
    z,
    radiusX: monotoneCubic(zValues, stations.map(station => station.radiusX), z),
    radiusY: monotoneCubic(zValues, stations.map(station => station.radiusY), z),
    centreY: monotoneCubic(zValues, stations.map(station => station.centreY ?? 0), z)
  };
}

function sampleFuselageStations(
  stations: readonly FuselageStation[],
  subdivisions: number,
  cutout?: FuselageCutout
): FuselageStation[] {
  const zValues: number[] = [];
  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < subdivisions; j++) zValues.push(THREE.MathUtils.lerp(stations[i].z, stations[i + 1].z, j / subdivisions));
  }
  zValues.push(stations[stations.length - 1].z);
  if (cutout) {
    if (cutout.zMin > stations[0].z && cutout.zMin < stations[stations.length - 1].z) zValues.push(cutout.zMin);
    if (cutout.zMax > stations[0].z && cutout.zMax < stations[stations.length - 1].z) zValues.push(cutout.zMax);
  }
  zValues.sort((a, b) => a - b);
  return zValues.filter((value, i) => i === 0 || Math.abs(value - zValues[i - 1]) > 1e-7)
    .map(z => interpolateFuselage(stations, z));
}

/** Watertight, smooth elliptical loft from nose tip to tail cone. */
export function createFuselageGeometry(
  stations: readonly FuselageStation[] = A320_FUSELAGE_STATIONS,
  radialSegments = 48,
  cutout?: FuselageCutout,
  axialSubdivisions = 8
): THREE.BufferGeometry {
  if (stations.length < 3 || radialSegments < 12 || axialSubdivisions < 1) {
    throw new RangeError("Fuselage loft needs three stations, twelve radial segments and one axial subdivision.");
  }
  const loftStations = sampleFuselageStations(stations, axialSubdivisions, cutout);
  const positions: number[] = [];
  const indices: number[] = [];
  const rings = loftStations.length;
  for (const station of loftStations) {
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
    const faceCentreZ = (loftStations[ring].z + loftStations[ring + 1].z) * 0.5;
    for (let radial = 0; radial < radialSegments; radial++) {
      const next = (radial + 1) % radialSegments;
      const angle = (radial + 0.5) / radialSegments * Math.PI * 2;
      const spansCutout = cutout !== undefined &&
        loftStations[ring].z >= cutout.zMin - 1e-7 &&
        loftStations[ring + 1].z <= cutout.zMax + 1e-7;
      const inCutout = spansCutout &&
        angle >= cutout!.angleMin && angle <= cutout!.angleMax;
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
  positions.push(0, loftStations[0].centreY ?? 0, loftStations[0].z);
  const rearCentre = positions.length / 3;
  positions.push(0, loftStations[rings - 1].centreY ?? 0, loftStations[rings - 1].z);
  const lastRing = (rings - 1) * radialSegments;
  for (let radial = 0; radial < radialSegments; radial++) {
    const next = (radial + 1) % radialSegments;
    indices.push(frontCentre, next, radial);
    indices.push(rearCentre, lastRing + radial, lastRing + next);
  }
  return finishGeometry(positions, indices, "cylindrical-z");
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
  if (z < stations[0].z || z > stations[stations.length - 1].z) {
    throw new RangeError("Fuselage surface query lies outside the supplied loft stations.");
  }
  const station = interpolateFuselage(stations, z);
  return new THREE.Vector3(
    Math.cos(angle) * station.radiusX * surfaceScale,
    (station.centreY ?? 0) + Math.sin(angle) * station.radiusY * surfaceScale,
    z
  );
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
  return finishGeometry(positions, indices, "cylindrical-z");
}


export interface FuselagePaneProfile {
  zFront: number;
  zRear: number;
  frontAngleMin: number;
  frontAngleMax: number;
  rearAngleMin: number;
  rearAngleMax: number;
}

/** Curved, trapezoidal glazing pane sampled directly from the fuselage skin. */
export function createFuselagePaneGeometry(
  stations: readonly FuselageStation[],
  pane: FuselagePaneProfile,
  longitudinalSegments = 20,
  angularSegments = 12,
  surfaceScale = 1.006,
  cornerRadiusFraction = 0.075
): THREE.BufferGeometry {
  if (stations.length < 2 || pane.zFront >= pane.zRear ||
      pane.frontAngleMin >= pane.frontAngleMax ||
      pane.rearAngleMin >= pane.rearAngleMax ||
      longitudinalSegments < 2 || angularSegments < 2 || surfaceScale <= 1 ||
      cornerRadiusFraction < 0 || cornerRadiusFraction > 0.22) {
    throw new RangeError("Invalid curved fuselage pane profile.");
  }
  if (pane.zFront < stations[0].z || pane.zRear > stations[stations.length - 1].z) {
    throw new RangeError("Fuselage pane lies outside the body loft.");
  }
  const columns = angularSegments + 1;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row <= longitudinalSegments; row++) {
    const u = row / longitudinalSegments;
    const z = THREE.MathUtils.lerp(pane.zFront, pane.zRear, u);
    const lowBase = THREE.MathUtils.lerp(pane.frontAngleMin, pane.rearAngleMin, u);
    const highBase = THREE.MathUtils.lerp(pane.frontAngleMax, pane.rearAngleMax, u);
    const cornerProgress = cornerRadiusFraction > 0
      ? THREE.MathUtils.clamp(Math.min(u, 1 - u) / cornerRadiusFraction, 0, 1)
      : 1;
    const cornerInset = cornerRadiusFraction *
      (1 - Math.sqrt(Math.max(0, 1 - (1 - cornerProgress) ** 2)));
    const paneWidth = highBase - lowBase;
    const low = lowBase + paneWidth * cornerInset;
    const high = highBase - paneWidth * cornerInset;
    for (let column = 0; column <= angularSegments; column++) {
      const v = column / angularSegments;
      const angle = THREE.MathUtils.lerp(low, high, v);
      const point = fuselageSurfacePointAt(stations, z, angle, surfaceScale);
      positions.push(point.x, point.y, point.z);
    }
  }
  for (let row = 0; row < longitudinalSegments; row++) {
    for (let column = 0; column < angularSegments; column++) {
      const a = row * columns + column;
      const b = a + 1;
      const c = a + columns;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  return finishGeometry(positions, indices, "cylindrical-z");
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
  const spans = stations.map(station => station.span);
  return {
    chord: monotoneCubic(spans, stations.map(station => station.chord), s),
    leadingZ: monotoneCubic(spans, stations.map(station => station.leadingZ), s),
    baseY: monotoneCubic(spans, stations.map(station => station.baseY), s)
  };
}

export function airfoilUpperSurfaceOffset(chordFraction: number, chord: number, thicknessRatio = 0.12): number {
  return airfoilCamber(chordFraction, chord) + airfoilThickness(chordFraction, chord, thicknessRatio);
}

export function airfoilLowerSurfaceOffset(chordFraction: number, chord: number, thicknessRatio = 0.12): number {
  return airfoilCamber(chordFraction, chord) - airfoilThickness(chordFraction, chord, thicknessRatio);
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
  return finishGeometry(positions, indices, "span-x");
}


/**
 * Airfoil panel sampled from the actual wing/tail upper skin. Local origin is
 * the centre-span hinge point; its upper vertices coincide with the parent
 * lifting surface and the lower skin is buried by a small overlap.
 */
export function createLiftingSurfacePanelGeometry(
  stations: readonly LiftingSurfaceStation[],
  spanStart: number,
  spanEnd: number,
  chordStartFraction: number,
  chordEndFraction: number,
  wingThicknessRatio = 0.115,
  panelThickness = 0.032,
  spanSegments = 18,
  chordSegments = 28
): THREE.BufferGeometry {
  if (stations.length < 2 || spanStart >= spanEnd ||
      spanStart < stations[0].span || spanEnd > stations[stations.length - 1].span ||
      chordStartFraction < 0 || chordEndFraction > 1 ||
      chordStartFraction >= chordEndFraction ||
      wingThicknessRatio <= 0 || panelThickness <= 0 ||
      spanSegments < 2 || chordSegments < 4) {
    throw new RangeError("Invalid conformal lifting-surface panel.");
  }
  const centreSpan = (spanStart + spanEnd) * 0.5;
  const anchor = surfacePointAtSpan(stations, centreSpan);
  const anchorZ = anchor.leadingZ + anchor.chord * chordStartFraction;
  const anchorY = anchor.baseY + airfoilUpperSurfaceOffset(chordStartFraction, anchor.chord, wingThicknessRatio);
  const columns = chordSegments + 1;
  const rows = spanSegments + 1;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let row = 0; row < rows; row++) {
    const span = THREE.MathUtils.lerp(spanStart, spanEnd, row / spanSegments);
    const section = surfacePointAtSpan(stations, span);
    for (let column = 0; column < columns; column++) {
      const fraction = THREE.MathUtils.lerp(chordStartFraction, chordEndFraction, column / chordSegments);
      const x = span - centreSpan;
      const y = section.baseY + airfoilUpperSurfaceOffset(fraction, section.chord, wingThicknessRatio) - anchorY;
      const z = section.leadingZ + section.chord * fraction - anchorZ;
      positions.push(x, y, z);
    }
  }

  const bottomBase = positions.length / 3;
  for (let row = 0; row < rows; row++) {
    const span = THREE.MathUtils.lerp(spanStart, spanEnd, row / spanSegments);
    const section = surfacePointAtSpan(stations, span);
    for (let column = 0; column < columns; column++) {
      const fraction = THREE.MathUtils.lerp(chordStartFraction, chordEndFraction, column / chordSegments);
      const x = span - centreSpan;
      const y = section.baseY + airfoilUpperSurfaceOffset(fraction, section.chord, wingThicknessRatio) - anchorY - panelThickness;
      const z = section.leadingZ + section.chord * fraction - anchorZ;
      positions.push(x, y, z);
    }
  }

  const top = (row: number, column: number) => row * columns + column;
  const bottom = (row: number, column: number) => bottomBase + row * columns + column;
  for (let row = 0; row < spanSegments; row++) {
    for (let column = 0; column < chordSegments; column++) {
      const a = top(row, column), b = top(row, column + 1);
      const c = top(row + 1, column), d = top(row + 1, column + 1);
      const ba = bottom(row, column), bb = bottom(row, column + 1);
      const bc = bottom(row + 1, column), bd = bottom(row + 1, column + 1);
      indices.push(a, b, c, b, d, c, ba, bc, bb, bb, bc, bd);
    }
  }
  for (let row = 0; row < spanSegments; row++) {
    for (const column of [0, chordSegments]) {
      const a = top(row, column), b = bottom(row, column);
      const c = bottom(row + 1, column), d = top(row + 1, column);
      addQuad(positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2]));
    }
  }
  for (const row of [0, spanSegments]) {
    for (let column = 0; column < chordSegments; column++) {
      const a = top(row, column), b = top(row, column + 1);
      const c = bottom(row, column + 1), d = bottom(row, column);
      addQuad(positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2]));
    }
  }
  return finishGeometry(positions, indices, "span-x");
}


export interface AxialNacelleStation {
  z: number;
  outerRadiusX: number;
  outerRadiusY: number;
  innerRadiusX: number;
  innerRadiusY: number;
}

/**
 * Closed-wall annular turbofan nacelle. Unlike a capped fuselage loft, this
 * mesh has an open intake and exhaust with inner barrel and lip surfaces.
 */
export function createAxialNacelleGeometry(
  stations: readonly AxialNacelleStation[],
  radialSegments = 96
): THREE.BufferGeometry {
  if (stations.length < 2 || radialSegments < 24) {
    throw new RangeError("Nacelle loft needs at least two stations and 24 radial segments.");
  }
  for (let i = 0; i < stations.length; i++) {
    const station = stations[i];
    if (!Number.isFinite(station.z) ||
        station.outerRadiusX <= station.innerRadiusX ||
        station.outerRadiusY <= station.innerRadiusY ||
        station.innerRadiusX <= 0 || station.innerRadiusY <= 0 ||
        (i > 0 && station.z <= stations[i - 1].z)) {
      throw new RangeError("Nacelle radii must be positive, nested and ordered along the engine axis.");
    }
  }

  const positions: number[] = [];
  const indices: number[] = [];
  const rowWidth = radialSegments * 2;
  for (const station of stations) {
    for (const [rx, ry] of [
      [station.outerRadiusX, station.outerRadiusY],
      [station.innerRadiusX, station.innerRadiusY]
    ]) {
      for (let segment = 0; segment < radialSegments; segment++) {
        const angle = segment / radialSegments * Math.PI * 2;
        positions.push(Math.cos(angle) * rx, Math.sin(angle) * ry, station.z);
      }
    }
  }
  const outer = (row: number, segment: number) => row * rowWidth + (segment % radialSegments);
  const inner = (row: number, segment: number) => row * rowWidth + radialSegments + (segment % radialSegments);

  for (let row = 0; row < stations.length - 1; row++) {
    for (let segment = 0; segment < radialSegments; segment++) {
      const a = outer(row, segment), b = outer(row, segment + 1);
      const c = outer(row + 1, segment), d = outer(row + 1, segment + 1);
      indices.push(a, b, c, b, d, c);

      const ia = inner(row, segment), ib = inner(row, segment + 1);
      const ic = inner(row + 1, segment), id = inner(row + 1, segment + 1);
      indices.push(ia, ic, ib, ib, ic, id);
    }
  }

  // Annular end lips join the outer and inner barrel but leave the airflow path open.
  for (const row of [0, stations.length - 1]) {
    for (let segment = 0; segment < radialSegments; segment++) {
      const a = outer(row, segment), b = outer(row, segment + 1);
      const c = inner(row, segment + 1), d = inner(row, segment);
      if (row === 0) indices.push(a, b, c, a, c, d);
      else indices.push(a, c, b, a, d, c);
    }
  }

  return finishGeometry(positions, indices, "cylindrical-z");
}

/** Swept, cambered three-dimensional fan blade in an axial XY rotor plane. */
export function createTurbofanFanBladeGeometry(
  rootRadius = 0.22,
  tipRadius = 1.05,
  rootChord = 0.27,
  tipChord = 0.105,
  thicknessRatio = 0.15,
  radialSegments = 24,
  chordSegments = 14
): THREE.BufferGeometry {
  if (rootRadius <= 0 || tipRadius <= rootRadius || rootChord <= 0 || tipChord <= 0 ||
      thicknessRatio <= 0 || radialSegments < 4 || chordSegments < 4) {
    throw new RangeError("Invalid turbofan fan-blade geometry.");
  }
  const rows = radialSegments + 1;
  const columns = chordSegments + 1;
  const positions: number[] = [];
  const indices: number[] = [];
  for (const surface of [1, -1]) {
    for (let row = 0; row < rows; row++) {
      const t = row / radialSegments;
      const radius = THREE.MathUtils.lerp(rootRadius, tipRadius, t);
      const chord = THREE.MathUtils.lerp(rootChord, tipChord, t);
      const sweep = 0.13 * t * t;
      for (let column = 0; column < columns; column++) {
        const f = column / chordSegments;
        const tangential = sweep + (f - 0.5) * chord;
        const axial = airfoilCamber(f, chord) * 0.15 +
          surface * airfoilThickness(f, chord, thicknessRatio);
        positions.push(radius, tangential, axial);
      }
    }
  }
  const surfaceVertexCount = rows * columns;
  const top = (row: number, column: number) => row * columns + column;
  const bottom = (row: number, column: number) => surfaceVertexCount + row * columns + column;
  for (let row = 0; row < radialSegments; row++) {
    for (let column = 0; column < chordSegments; column++) {
      const a = top(row, column), b = top(row, column + 1);
      const c = top(row + 1, column), d = top(row + 1, column + 1);
      const ba = bottom(row, column), bb = bottom(row, column + 1);
      const bc = bottom(row + 1, column), bd = bottom(row + 1, column + 1);
      indices.push(a, b, c, b, d, c, ba, bc, bb, bb, bc, bd);
    }
  }
  for (let row = 0; row < radialSegments; row++) {
    for (const column of [0, chordSegments]) {
      const a = top(row, column), b = bottom(row, column);
      const c = bottom(row + 1, column), d = top(row + 1, column);
      addQuad(positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2]));
    }
  }
  for (const row of [0, radialSegments]) {
    for (let column = 0; column < chordSegments; column++) {
      const a = top(row, column), b = top(row, column + 1);
      const c = bottom(row, column + 1), d = bottom(row, column);
      addQuad(positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2]));
    }
  }
  return finishGeometry(positions, indices, "span-x");
}

export function verticalSurfacePointAtHeight(
  stations: readonly VerticalSurfaceStation[],
  height: number
): VerticalSurfaceStation {
  if (stations.length < 2) throw new RangeError("A vertical surface needs at least two height stations.");
  const h = THREE.MathUtils.clamp(height, stations[0].height, stations[stations.length - 1].height);
  const heights = stations.map(station => station.height);
  return {
    height: h,
    chord: monotoneCubic(heights, stations.map(station => station.chord), h),
    leadingZ: monotoneCubic(heights, stations.map(station => station.leadingZ), h),
    centreX: monotoneCubic(heights, stations.map(station => station.centreX ?? 0), h)
  };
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
  const heights = stations.map(station => station.height);
  const interpolate = (height: number): VerticalSurfaceStation => ({
    height,
    chord: monotoneCubic(heights, stations.map(station => station.chord), height),
    leadingZ: monotoneCubic(heights, stations.map(station => station.leadingZ), height),
    centreX: monotoneCubic(heights, stations.map(station => station.centreX ?? 0), height)
  });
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
  return finishGeometry(positions, indices, "vertical-y");
}


/** Rudder panel cut from the parent fin's swept airfoil shell. */
export function createVerticalFinPanelGeometry(
  stations: readonly VerticalSurfaceStation[],
  heightStart: number,
  heightEnd: number,
  chordStartFraction: number,
  chordEndFraction = 0.985,
  finThicknessRatio = 0.10,
  panelThickness = 0.035,
  heightSegments = 24,
  chordSegments = 28
): THREE.BufferGeometry {
  if (stations.length < 2 || heightStart >= heightEnd ||
      heightStart < stations[0].height || heightEnd > stations[stations.length - 1].height ||
      chordStartFraction < 0 || chordEndFraction > 1 ||
      chordStartFraction >= chordEndFraction || panelThickness <= 0 ||
      heightSegments < 2 || chordSegments < 4) {
    throw new RangeError("Invalid conformal fin control-surface panel.");
  }
  const heights = stations.map(station => station.height);
  const interpolate = (height: number): VerticalSurfaceStation => ({
    height,
    chord: monotoneCubic(heights, stations.map(station => station.chord), height),
    leadingZ: monotoneCubic(heights, stations.map(station => station.leadingZ), height),
    centreX: monotoneCubic(heights, stations.map(station => station.centreX ?? 0), height)
  });
  const centreHeight = (heightStart + heightEnd) * 0.5;
  const anchor = interpolate(centreHeight);
  const anchorZ = anchor.leadingZ + anchor.chord * chordStartFraction;
  const columns = chordSegments + 1;
  const rows = heightSegments + 1;
  const positions: number[] = [];
  const indices: number[] = [];
  for (const surface of [1, -1]) {
    for (let row = 0; row < rows; row++) {
      const t = row / heightSegments;
      const height = THREE.MathUtils.lerp(heightStart, heightEnd, t);
      const section = interpolate(height);
      for (let column = 0; column < columns; column++) {
        const fraction = THREE.MathUtils.lerp(chordStartFraction, chordEndFraction, column / chordSegments);
        const x = (section.centreX ?? 0) - (anchor.centreX ?? 0) +
          surface * (airfoilThickness(fraction, section.chord, finThicknessRatio) + panelThickness * 0.5);
        const z = section.leadingZ + section.chord * fraction - anchorZ;
        positions.push(x, height - centreHeight, z);
      }
    }
  }
  const surfaceVertexCount = rows * columns;
  const front = (row: number, column: number) => row * columns + column;
  const back = (row: number, column: number) => surfaceVertexCount + row * columns + column;
  for (let row = 0; row < heightSegments; row++) {
    for (let column = 0; column < chordSegments; column++) {
      const a = front(row, column), b = front(row, column + 1);
      const c = front(row + 1, column), d = front(row + 1, column + 1);
      const ba = back(row, column), bb = back(row, column + 1);
      const bc = back(row + 1, column), bd = back(row + 1, column + 1);
      indices.push(a, b, c, b, d, c, ba, bc, bb, bb, bc, bd);
    }
  }
  for (let row = 0; row < heightSegments; row++) {
    for (const column of [0, chordSegments]) {
      const a = front(row, column), b = back(row, column);
      const c = back(row + 1, column), d = front(row + 1, column);
      addQuad(positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2]));
    }
  }
  for (const row of [0, heightSegments]) {
    for (let column = 0; column < chordSegments; column++) {
      const a = front(row, column), b = front(row, column + 1);
      const c = back(row, column + 1), d = back(row, column);
      addQuad(positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2]));
    }
  }
  return finishGeometry(positions, indices, "vertical-y");
}

/** Closed, smooth airfoil control panel; local z=0 is the hinge line. */
export function createControlPanelGeometry(
  spanLength: number,
  rootChord: number,
  tipChord = rootChord,
  thickness = 0.085
): THREE.BufferGeometry {
  if (spanLength <= 0 || rootChord <= 0 || tipChord <= 0 || thickness <= 0) {
    throw new RangeError("Control panel dimensions must be positive.");
  }
  const spanSegments = 16, chordSegments = 28, columns = chordSegments + 1, rows = spanSegments + 1;
  const positions: number[] = [], indices: number[] = [];
  const half = spanLength * 0.5;
  const ratio = THREE.MathUtils.clamp(thickness / Math.max(rootChord, tipChord) * 2.8, 0.045, 0.14);
  for (let row = 0; row < rows; row++) {
    const t = row / spanSegments, x = THREE.MathUtils.lerp(-half, half, t);
    const chord = THREE.MathUtils.lerp(rootChord, tipChord, t);
    for (let col = 0; col < columns; col++) {
      const f = col / chordSegments;
      positions.push(x, airfoilCamber(f, chord) + airfoilThickness(f, chord, ratio), chord * f);
    }
  }
  const bottomBase = rows * columns;
  for (let row = 0; row < rows; row++) {
    const t = row / spanSegments, x = THREE.MathUtils.lerp(-half, half, t);
    const chord = THREE.MathUtils.lerp(rootChord, tipChord, t);
    for (let col = 0; col < columns; col++) {
      const f = col / chordSegments;
      positions.push(x, airfoilCamber(f, chord) - airfoilThickness(f, chord, ratio), chord * f);
    }
  }
  const top = (r: number, c: number) => r * columns + c;
  const bottom = (r: number, c: number) => bottomBase + r * columns + c;
  for (let row = 0; row < spanSegments; row++) {
    for (let col = 0; col < chordSegments; col++) {
      const a = top(row, col), b = top(row, col + 1), c = top(row + 1, col), d = top(row + 1, col + 1);
      const ba = bottom(row, col), bb = bottom(row, col + 1), bc = bottom(row + 1, col), bd = bottom(row + 1, col + 1);
      indices.push(a, b, c, b, d, c, ba, bc, bb, bb, bc, bd);
    }
  }
  for (let row = 0; row < spanSegments; row++) {
    for (const col of [0, chordSegments]) {
      const a = top(row, col), b = bottom(row, col), c = bottom(row + 1, col), d = top(row + 1, col);
      addQuad(positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2]));
    }
  }
  for (const row of [0, spanSegments]) {
    for (let col = 0; col < chordSegments; col++) {
      const a = top(row, col), b = top(row, col + 1), c = bottom(row, col + 1), d = bottom(row, col);
      addQuad(positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2]));
    }
  }
  return finishGeometry(positions, indices, "span-x");
}

/** Closed, tapered airfoil rudder panel with an optional swept tip hinge. */
export function createVerticalControlPanelGeometry(
  height: number,
  chord: number,
  thickness = 0.09,
  tipChord = chord * 0.84,
  tipLeadingOffset = 0
): THREE.BufferGeometry {
  if (height <= 0 || chord <= 0 || tipChord <= 0 || thickness <= 0) {
    throw new RangeError("Vertical control panel dimensions must be positive.");
  }
  const heightSegments = 24, chordSegments = 24, columns = chordSegments + 1, rows = heightSegments + 1;
  const positions: number[] = [], indices: number[] = [];
  const ratio = THREE.MathUtils.clamp(thickness / Math.max(chord, tipChord) * 2.8, 0.045, 0.14);
  for (let row = 0; row < rows; row++) {
    const t = row / heightSegments, h = t * height, localChord = THREE.MathUtils.lerp(chord, tipChord, t);
    for (let col = 0; col < columns; col++) {
      const f = col / chordSegments;
      positions.push(airfoilThickness(f, localChord, ratio), h, tipLeadingOffset * t + localChord * f);
    }
  }
  const backBase = rows * columns;
  for (let row = 0; row < rows; row++) {
    const t = row / heightSegments, h = t * height, localChord = THREE.MathUtils.lerp(chord, tipChord, t);
    for (let col = 0; col < columns; col++) {
      const f = col / chordSegments;
      positions.push(-airfoilThickness(f, localChord, ratio), h, tipLeadingOffset * t + localChord * f);
    }
  }
  const front = (r: number, c: number) => r * columns + c;
  const back = (r: number, c: number) => backBase + r * columns + c;
  for (let row = 0; row < heightSegments; row++) {
    for (let col = 0; col < chordSegments; col++) {
      const a = front(row, col), b = front(row, col + 1), c = front(row + 1, col), d = front(row + 1, col + 1);
      const ba = back(row, col), bb = back(row, col + 1), bc = back(row + 1, col), bd = back(row + 1, col + 1);
      indices.push(a, b, c, b, d, c, ba, bc, bb, bb, bc, bd);
    }
  }
  for (let row = 0; row < heightSegments; row++) {
    for (const col of [0, chordSegments]) {
      const a = front(row, col), b = back(row, col), c = back(row + 1, col), d = front(row + 1, col);
      addQuad(positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2]));
    }
  }
  for (const row of [0, heightSegments]) {
    for (let col = 0; col < chordSegments; col++) {
      const a = front(row, col), b = front(row, col + 1), c = back(row, col + 1), d = back(row, col);
      addQuad(positions, indices,
        new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]),
        new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]),
        new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]),
        new THREE.Vector3(positions[d * 3], positions[d * 3 + 1], positions[d * 3 + 2]));
    }
  }
  return finishGeometry(positions, indices, "vertical-y");
}

/** Flush rounded access panel, bevelled into a thin aircraft-skin hatch. */
export function createRoundedAccessPanelGeometry(
  width: number,
  length: number,
  thickness = 0.026,
  cornerRadius = Math.min(width, length) * 0.16
): THREE.BufferGeometry {
  if (width <= 0 || length <= 0 || thickness <= 0 || cornerRadius <= 0 || cornerRadius * 2 >= Math.min(width, length)) {
    throw new RangeError("Invalid access-panel dimensions.");
  }
  const halfW = width / 2, halfL = length / 2, r = cornerRadius;
  const shape = new THREE.Shape();
  shape.moveTo(-halfW + r, -halfL);
  shape.lineTo(halfW - r, -halfL);
  shape.quadraticCurveTo(halfW, -halfL, halfW, -halfL + r);
  shape.lineTo(halfW, halfL - r);
  shape.quadraticCurveTo(halfW, halfL, halfW - r, halfL);
  shape.lineTo(-halfW + r, halfL);
  shape.quadraticCurveTo(-halfW, halfL, -halfW, halfL - r);
  shape.lineTo(-halfW, -halfL + r);
  shape.quadraticCurveTo(-halfW, -halfL, -halfW + r, -halfL);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness, bevelEnabled: true, bevelSegments: 3,
    bevelSize: Math.min(thickness * 0.32, r * 0.08),
    bevelThickness: thickness * 0.32, curveSegments: 12, steps: 1
  });
  geometry.rotateX(Math.PI / 2);
  const positions = geometry.getAttribute("position");
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox!;
  const extentX = Math.max(1e-6, bounds.max.x - bounds.min.x);
  const extentZ = Math.max(1e-6, bounds.max.z - bounds.min.z);
  const uvs = new Float32Array(positions.count * 2);
  for (let index = 0; index < positions.count; index++) {
    uvs[index * 2] = (positions.getX(index) - bounds.min.x) / extentX;
    uvs[index * 2 + 1] = (positions.getZ(index) - bounds.min.z) / extentZ;
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute("uv2", new THREE.BufferAttribute(uvs.slice(), 2));
  if (geometry.index === null) {
    const sequentialIndices = new Uint32Array(positions.count);
    for (let index = 0; index < sequentialIndices.length; index++) sequentialIndices[index] = index;
    geometry.setIndex(new THREE.BufferAttribute(sequentialIndices, 1));
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

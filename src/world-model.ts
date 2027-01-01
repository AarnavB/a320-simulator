import { WORLD_AIRPORTS, type Airport } from "./airports";

export const WORLD_TILE_METERS = 6000;
export const WORLD_ANCHOR_LAT = 13.1986;
export const WORLD_ANCHOR_LON = 77.7066;
const WORLD_COS_LAT = Math.cos(WORLD_ANCHOR_LAT * Math.PI / 180);

const AIRPORT_POSITIONS = WORLD_AIRPORTS.map(airport => ({
  x: (airport.longitude - WORLD_ANCHOR_LON) * 111320 * WORLD_COS_LAT,
  z: (WORLD_ANCHOR_LAT - airport.latitude) * 110540,
  elevationM: airport.elevationFt * 0.3048
}));

const WATER_BODIES = [
  { x: -42000, z: -52000, rx: 5200, rz: 7100, level: 746 },
  { x: 36500, z: 42500, rx: 8400, rz: 5100, level: 708 },
  { x: 96000, z: -78000, rx: 6200, rz: 4300, level: 660 },
  { x: -86000, z: 105000, rx: 9400, rz: 6400, level: 724 },
  { x: 70000, z: 122000, rx: 4300, rz: 7600, level: 690 }
] as const;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / Math.max(1e-9, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function worldPositionForAirport(airport: Airport): { x: number; z: number } {
  return {
    x: (airport.longitude - WORLD_ANCHOR_LON) * 111320 * WORLD_COS_LAT,
    z: (WORLD_ANCHOR_LAT - airport.latitude) * 110540
  };
}

export function deterministicNoise(x: number, z: number): number {
  const value = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return value - Math.floor(value);
}

function smoothNoise(x: number, z: number): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = deterministicNoise(ix, iz);
  const b = deterministicNoise(ix + 1, iz);
  const c = deterministicNoise(ix, iz + 1);
  const d = deterministicNoise(ix + 1, iz + 1);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sz);
}

function ridgedMultifractal(x: number, z: number): number {
  let sum = 0;
  let amplitude = 0.58;
  let frequency = 1;
  let weight = 1;
  let normaliser = 0;
  for (let octave = 0; octave < 5; octave++) {
    const signal = 1 - Math.abs(smoothNoise(x * frequency, z * frequency) * 2 - 1);
    const ridge = signal * signal * weight;
    sum += ridge * amplitude;
    normaliser += amplitude;
    weight = clamp(ridge * 2.05, 0, 1);
    frequency *= 2.03;
    amplitude *= 0.52;
  }
  return normaliser > 0 ? sum / normaliser : 0;
}

export function worldWaterLevel(x: number, z: number): number | null {
  const westCoast = -178000 + Math.sin(z * 0.000022) * 8500 + Math.sin(z * 0.000071) * 2200;
  const eastCoast = 178000 + Math.sin(z * 0.000017 + 1.3) * 11000;
  if (x < westCoast || x > eastCoast) return 0;

  for (const lake of WATER_BODIES) {
    const nx = (x - lake.x) / lake.rx;
    const nz = (z - lake.z) / lake.rz;
    const edgeNoise = 1 + (deterministicNoise(x * 0.006, z * 0.006) - 0.5) * 0.11;
    if (nx * nx + nz * nz < edgeNoise) return lake.level;
  }

  if (z > -190000 && z < 190000) {
    const riverX = -47500 + Math.sin(z * 0.000019) * 17000 + Math.sin(z * 0.000052) * 3600;
    const riverWidth = 180 + (Math.sin(z * 0.00013) + 1) * 70;
    if (Math.abs(x - riverX) < riverWidth) return 660 + (z + 190000) * 0.00019;
  }
  return null;
}

export function worldTerrainElevation(x: number, z: number): number {
  const broad =
    Math.sin(x * 0.000026) * 48 +
    Math.cos(z * 0.000031) * 42 +
    Math.sin((x + z) * 0.000018) * 28;
  const ridges = (ridgedMultifractal(x * 0.000052 + 13.7, z * 0.000052 - 8.2) - 0.42) * 210;
  const secondary = (ridgedMultifractal(x * 0.00016 - 5.1, z * 0.00016 + 17.4) - 0.40) * 48;
  const spine = Math.exp(-Math.pow((x + 52000) / 24500, 2)) *
    (ridgedMultifractal(x * 0.00011 + 9.1, z * 0.000085 - 2.4) - 0.28) * 350;
  let elevation = 850 + broad + ridges + secondary + spine;

  const westCoast = -178000 + Math.sin(z * 0.000022) * 8500 + Math.sin(z * 0.000071) * 2200;
  const eastCoast = 178000 + Math.sin(z * 0.000017 + 1.3) * 11000;
  if (x < westCoast + 11000) {
    const blend = smoothstep(westCoast - 7500, westCoast + 11000, x);
    elevation = lerp(0, elevation, blend);
  } else if (x > eastCoast - 9000) {
    const blend = 1 - smoothstep(eastCoast - 9000, eastCoast + 8000, x);
    elevation = lerp(0, elevation, blend);
  }

  for (const airport of AIRPORT_POSITIONS) {
    const distance = Math.hypot(x - airport.x, z - airport.z);
    const blend = 1 - smoothstep(1250, 5200, distance);
    if (blend > 0) elevation = lerp(elevation, airport.elevationM, blend);
  }

  const waterLevel = worldWaterLevel(x, z);
  if (waterLevel !== null) elevation = waterLevel - 5.5;
  return elevation;
}

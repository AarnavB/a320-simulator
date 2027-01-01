import { clamp, deterministicNoise, lerp, smoothstep, worldTerrainElevation, worldWaterLevel } from "./world-model";

export interface TerrainChunkData {
  positions: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  waterPositions: Float32Array;
  waterIndices: Uint32Array;
}

/**
 * Creates a compact, indexed heightfield patch. This pure function is also
 * called by the Web Worker so expensive noise sampling never blocks UI input.
 */
export function generateTerrainChunkData(
  tileEast: number,
  tileSouth: number,
  tileMeters: number,
  segments: number
): TerrainChunkData {
  if (!Number.isFinite(tileEast) || !Number.isFinite(tileSouth) ||
      !Number.isFinite(tileMeters) || tileMeters <= 0 ||
      !Number.isInteger(segments) || segments < 2 || segments > 128) {
    throw new RangeError("Invalid terrain chunk dimensions or topology.");
  }

  const stride = segments + 1;
  const vertexCount = stride * stride;
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const waterPositions = new Float32Array(vertexCount * 3);
  const waterLevels = new Float32Array(vertexCount);
  const isWater = new Uint8Array(vertexCount);
  const indices = new Uint32Array(segments * segments * 6);
  const waterIndexList: number[] = [];
  const step = tileMeters / segments;
  const half = tileMeters * 0.5;
  const noise = new Float32Array(vertexCount);

  for (let row = 0; row <= segments; row++) {
    const localZ = -half + row * step;
    const worldZ = tileSouth + localZ;
    for (let column = 0; column <= segments; column++) {
      const localX = -half + column * step;
      const worldX = tileEast + localX;
      const index = row * stride + column;
      const elevation = worldTerrainElevation(worldX, worldZ);
      const water = worldWaterLevel(worldX, worldZ);
      positions[index * 3] = localX;
      positions[index * 3 + 1] = elevation;
      positions[index * 3 + 2] = localZ;
      waterPositions[index * 3] = localX;
      waterPositions[index * 3 + 1] = water ?? 0;
      waterPositions[index * 3 + 2] = localZ;
      if (water !== null) {
        isWater[index] = 1;
        waterLevels[index] = water;
      }

      const slopeNoise = deterministicNoise(worldX * 0.002, worldZ * 0.002);
      noise[index] = slopeNoise;
      const altitude = clamp((elevation - 650) / 700, 0, 1);
      const rock = smoothstep(0.54, 0.92, altitude + slopeNoise * 0.12);
      const lowland = lerp(0.13, 0.23, slopeNoise);
      colors[index * 3] = water !== null ? 0.13 : lerp(lowland, 0.31, rock);
      colors[index * 3 + 1] = water !== null ? 0.24 : lerp(0.24 + slopeNoise * 0.04, 0.29, rock);
      colors[index * 3 + 2] = water !== null ? 0.22 : lerp(0.11, 0.24, rock);
    }
  }

  let cursor = 0;
  for (let row = 0; row < segments; row++) {
    for (let column = 0; column < segments; column++) {
      const a = row * stride + column;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // Counter-clockwise winding as seen from above (+Y).
      indices[cursor++] = a; indices[cursor++] = c; indices[cursor++] = b;
      indices[cursor++] = b; indices[cursor++] = c; indices[cursor++] = d;

      const triangles = [[a, c, b], [b, c, d]] as const;
      for (const triangle of triangles) {
        const [v0, v1, v2] = triangle;
        if (!isWater[v0] || !isWater[v1] || !isWater[v2]) continue;
        const minLevel = Math.min(waterLevels[v0], waterLevels[v1], waterLevels[v2]);
        const maxLevel = Math.max(waterLevels[v0], waterLevels[v1], waterLevels[v2]);
        if (maxLevel - minLevel <= 8) waterIndexList.push(v0, v1, v2);
      }
    }
  }

  return {
    positions,
    colors,
    indices,
    waterPositions,
    waterIndices: new Uint32Array(waterIndexList)
  };
}

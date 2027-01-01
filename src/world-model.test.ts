import { describe, expect, it } from "vitest";
import { generateTerrainChunkData } from "./terrain-data";
import { worldPositionForAirport, worldTerrainElevation, worldWaterLevel } from "./world-model";
import { WORLD_AIRPORTS } from "./airports";

describe("procedural world model", () => {
  it("anchors the primary airport at the world origin", () => {
    expect(worldPositionForAirport(WORLD_AIRPORTS[0])).toEqual({ x: 0, z: 0 });
  });

  it("returns stable, finite terrain elevations", () => {
    const first = worldTerrainElevation(4200, -8700);
    const second = worldTerrainElevation(4200, -8700);
    expect(Number.isFinite(first)).toBe(true);
    expect(first).toBe(second);
  });

  it("returns water levels for the procedural sea and inland basins", () => {
    expect(worldWaterLevel(-200000, 0)).toBe(0);
    expect(worldWaterLevel(-42000, -52000)).not.toBeNull();
  });
});

describe("terrain chunk topology", () => {
  it("builds finite indexed multi-resolution heightfields with transferable buffers", () => {
    const data = generateTerrainChunkData(-180000, -3000, 6000, 8);
    expect(data.positions.length).toBe(9 * 9 * 3);
    expect(data.colors.length).toBe(data.positions.length);
    expect(data.indices.length).toBe(8 * 8 * 6);
    expect(data.waterPositions.length).toBe(data.positions.length);
    expect(data.indices.every(index => index < data.positions.length / 3)).toBe(true);
    expect(data.positions.every(Number.isFinite)).toBe(true);
  });

  it("shares identical sampled heights along adjacent tile edges", () => {
    const left = generateTerrainChunkData(3000, 3000, 6000, 8);
    const right = generateTerrainChunkData(9000, 3000, 6000, 8);
    const stride = 9;
    for (let row = 0; row <= 8; row++) {
      const leftEdge = (row * stride + 8) * 3 + 1;
      const rightEdge = (row * stride) * 3 + 1;
      expect(left.positions[leftEdge]).toBe(right.positions[rightEdge]);
    }
  });

  it("is deterministic for the same tile and LOD", () => {
    const first = generateTerrainChunkData(0, 0, 6000, 4);
    const second = generateTerrainChunkData(0, 0, 6000, 4);
    expect(Array.from(first.positions)).toEqual(Array.from(second.positions));
    expect(Array.from(first.indices)).toEqual(Array.from(second.indices));
  });

  it("rejects unreasonable topology sizes before allocating buffers", () => {
    expect(() => generateTerrainChunkData(0, 0, 6000, 0)).toThrow(RangeError);
    expect(() => generateTerrainChunkData(0, 0, 6000, 256)).toThrow(RangeError);
  });
});

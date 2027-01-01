import { generateTerrainChunkData } from "./terrain-data";
import type { TerrainWorkerRequest, TerrainWorkerResponse } from "./terrain-protocol";

const workerScope = self as unknown as {
  addEventListener(type: "message", listener: (event: MessageEvent<TerrainWorkerRequest>) => void): void;
  postMessage(message: TerrainWorkerResponse, transfer: Transferable[]): void;
};

workerScope.addEventListener("message", event => {
  const request = event.data;
  try {
    const data = generateTerrainChunkData(
      request.tileEast,
      request.tileSouth,
      request.tileMeters,
      request.segments
    );
    const response: TerrainWorkerResponse = {
      jobId: request.jobId,
      ok: true,
      positions: data.positions.buffer as ArrayBuffer,
      colors: data.colors.buffer as ArrayBuffer,
      indices: data.indices.buffer as ArrayBuffer,
      waterPositions: data.waterPositions.buffer as ArrayBuffer,
      waterIndices: data.waterIndices.buffer as ArrayBuffer
    };
    workerScope.postMessage(response, [
      data.positions.buffer as ArrayBuffer,
      data.colors.buffer as ArrayBuffer,
      data.indices.buffer as ArrayBuffer,
      data.waterPositions.buffer as ArrayBuffer,
      data.waterIndices.buffer as ArrayBuffer
    ]);
  } catch (error) {
    workerScope.postMessage({
      jobId: request.jobId,
      ok: false,
      error: error instanceof Error ? error.message : "Terrain worker failed."
    }, []);
  }
});

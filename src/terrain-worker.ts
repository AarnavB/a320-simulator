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
      positions: data.positions.buffer,
      colors: data.colors.buffer,
      indices: data.indices.buffer,
      waterPositions: data.waterPositions.buffer,
      waterIndices: data.waterIndices.buffer
    };
    workerScope.postMessage(response, [
      data.positions.buffer,
      data.colors.buffer,
      data.indices.buffer,
      data.waterPositions.buffer,
      data.waterIndices.buffer
    ]);
  } catch (error) {
    workerScope.postMessage({
      jobId: request.jobId,
      ok: false,
      error: error instanceof Error ? error.message : "Terrain worker failed."
    }, []);
  }
});

export interface TerrainWorkerRequest {
  jobId: number;
  tileEast: number;
  tileSouth: number;
  tileMeters: number;
  segments: number;
}

export interface TerrainWorkerResponse {
  jobId: number;
  ok: boolean;
  positions?: ArrayBuffer;
  colors?: ArrayBuffer;
  indices?: ArrayBuffer;
  waterPositions?: ArrayBuffer;
  waterIndices?: ArrayBuffer;
  error?: string;
}

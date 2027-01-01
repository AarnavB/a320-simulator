import type { Airport, Runway } from "./airports";

const AIRPORTS_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv";
const RUNWAYS_URL = "https://davidmegginson.github.io/ourairports-data/runways.csv";

type WorkerRequest = { type: "airports" | "runways" };
type WorkerResponse =
  | { type: "airports"; airports: Airport[] }
  | { type: "runways"; runways: Runway[] }
  | { type: "error"; message: string };

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"' && quoted) {
      value += '"';
      i++;
    } else if (ch === '"') {
      quoted = !quoted;
    } else if (ch === "," && !quoted) {
      result.push(value);
      value = "";
    } else {
      value += ch;
    }
  }
  result.push(value);
  return result;
}

function parseCsv(text: string): Record<string, string>[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]);
  const rows: Record<string, string>[] = [];
  for (let lineIndex = 1; lineIndex < lines.length; lineIndex++) {
    const cells = parseCsvLine(lines[lineIndex]);
    const row: Record<string, string> = {};
    for (let i = 0; i < headers.length; i++) row[headers[i]] = cells[i] ?? "";
    rows.push(row);
  }
  return rows;
}

async function loadAirports(): Promise<Airport[]> {
  const response = await fetch(AIRPORTS_URL, { cache: "force-cache" });
  if (!response.ok) throw new Error(`Airport dataset returned HTTP ${response.status}`);
  const rows = parseCsv(await response.text());
  return rows.map(row => ({
    id: row.id,
    ident: row.ident || row.gps_code || row.local_code,
    name: row.name,
    type: row.type,
    latitude: Number(row.latitude_deg),
    longitude: Number(row.longitude_deg),
    elevationFt: Number(row.elevation_ft) || 0,
    municipality: row.municipality || "",
    country: row.iso_country || "",
    iata: row.iata_code || ""
  })).filter(airport =>
    airport.ident &&
    airport.name &&
    Number.isFinite(airport.latitude) &&
    Number.isFinite(airport.longitude)
  );
}

async function loadRunways(): Promise<Runway[]> {
  const response = await fetch(RUNWAYS_URL, { cache: "force-cache" });
  if (!response.ok) throw new Error(`Runway dataset returned HTTP ${response.status}`);
  const rows = parseCsv(await response.text());
  return rows.filter(row => row.closed !== "1" && row.airport_ident).map(row => ({
    airportIdent: row.airport_ident,
    leIdent: row.le_ident || "",
    heIdent: row.he_ident || "",
    leHeading: Number(row.le_heading_degT) || 0,
    heHeading: Number(row.he_heading_degT) || 0,
    lengthFt: Number(row.length_ft) || 0,
    surface: row.surface || "Unknown"
  }));
}

self.addEventListener("message", async (event: MessageEvent<WorkerRequest>) => {
  try {
    const response: WorkerResponse = event.data.type === "airports"
      ? { type: "airports", airports: await loadAirports() }
      : { type: "runways", runways: await loadRunways() };
    self.postMessage(response);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    self.postMessage({ type: "error", message } satisfies WorkerResponse);
  }
});

export {};

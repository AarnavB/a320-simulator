export interface Airport {
  id: string;
  ident: string;
  name: string;
  type: string;
  latitude: number;
  longitude: number;
  elevationFt: number;
  municipality: string;
  country: string;
  iata: string;
}

export interface Runway {
  airportIdent: string;
  leIdent: string;
  heIdent: string;
  leHeading: number;
  heHeading: number;
  lengthFt: number;
  surface: string;
}

/**
 * AURELIA is a self-contained fictional flight region. Coordinates are kept
 * geographically coherent so the existing local-frame flight model can route
 * between airports; no remote airport, map or runway service is required.
 */
export const WORLD_AIRPORTS: Airport[] = [
  { id: "1", ident: "AURA", name: "Aurum International Airport", type: "large_airport", latitude: 13.1986, longitude: 77.7066, elevationFt: 2850, municipality: "Aurum City", country: "Aurelia", iata: "AUR" },
  { id: "2", ident: "LUMA", name: "Lumen Bay International Airport", type: "large_airport", latitude: 13.1400, longitude: 78.6000, elevationFt: 2460, municipality: "Lumen Bay", country: "Aurelia", iata: "LUM" },
  { id: "3", ident: "SOLI", name: "Solis Highlands Airport", type: "medium_airport", latitude: 14.0500, longitude: 77.0500, elevationFt: 3120, municipality: "Solis", country: "Aurelia", iata: "SOL" },
  { id: "4", ident: "MIRA", name: "Mirador International Airport", type: "large_airport", latitude: 12.2200, longitude: 77.0800, elevationFt: 2740, municipality: "Mirador", country: "Aurelia", iata: "MIR" },
  { id: "5", ident: "ELYS", name: "Elysian Valley Airport", type: "medium_airport", latitude: 13.7000, longitude: 76.4500, elevationFt: 2960, municipality: "Elysian Valley", country: "Aurelia", iata: "ELY" },
  { id: "6", ident: "ORIO", name: "Orion City International Airport", type: "large_airport", latitude: 14.2800, longitude: 78.3500, elevationFt: 2240, municipality: "Orion", country: "Aurelia", iata: "ORI" },
  { id: "7", ident: "KORA", name: "Koral Coast International Airport", type: "large_airport", latitude: 11.8800, longitude: 78.4200, elevationFt: 690, municipality: "Koral Coast", country: "Aurelia", iata: "KOR" },
  { id: "8", ident: "LYRA", name: "Lyra Regional Airport", type: "medium_airport", latitude: 15.1200, longitude: 77.7200, elevationFt: 2580, municipality: "Lyra", country: "Aurelia", iata: "LYR" },
  { id: "9", ident: "VYNE", name: "Vyne Bay International Airport", type: "large_airport", latitude: 12.4200, longitude: 79.2200, elevationFt: 420, municipality: "Vyne Bay", country: "Aurelia", iata: "VYN" },
  { id: "10", ident: "TARA", name: "Taranis Airport", type: "medium_airport", latitude: 11.7800, longitude: 76.7200, elevationFt: 3260, municipality: "Taranis", country: "Aurelia", iata: "TAR" },
  { id: "11", ident: "AZUR", name: "Azura International Airport", type: "large_airport", latitude: 14.7800, longitude: 76.3200, elevationFt: 3380, municipality: "Azura", country: "Aurelia", iata: "AZU" },
  { id: "12", ident: "NOVA", name: "Nova Ridge Airport", type: "medium_airport", latitude: 12.8800, longitude: 76.1800, elevationFt: 2910, municipality: "Nova Ridge", country: "Aurelia", iata: "NOV" }
];

const runwayData: Array<[string, string, string, number, number, number]> = [
  ["AURA", "09", "27", 92, 272, 13120],
  ["LUMA", "05", "23", 48, 228, 10800],
  ["SOLI", "12", "30", 121, 301, 9800],
  ["MIRA", "08", "26", 82, 262, 11200],
  ["ELYS", "04", "22", 42, 222, 9200],
  ["ORIO", "14", "32", 141, 321, 12400],
  ["KORA", "10", "28", 102, 282, 11600],
  ["LYRA", "03", "21", 32, 212, 9700],
  ["VYNE", "16", "34", 162, 342, 12500],
  ["TARA", "07", "25", 72, 252, 9100],
  ["AZUR", "11", "29", 112, 292, 10800],
  ["NOVA", "06", "24", 62, 242, 9400]
];

export const WORLD_RUNWAYS: Runway[] = runwayData.map(([airportIdent, leIdent, heIdent, leHeading, heHeading, lengthFt]) => ({
  airportIdent, leIdent, heIdent, leHeading, heHeading, lengthFt, surface: "Asphalt"
}));

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"' && quoted) { value += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) { result.push(value); value = ""; }
    else value += ch;
  }
  result.push(value);
  return result;
}

export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map(line => {
    const cells = parseCsvLine(line);
    const row: Record<string, string> = {};
    headers.forEach((header, index) => row[header] = cells[index] ?? "");
    return row;
  });
}

export class AirportRepository {
  readonly airports = WORLD_AIRPORTS;
  readonly runways = WORLD_RUNWAYS;
  readonly source = "Aurelia procedural world · 12 built-in airports";
  loading = false;
  private readonly byCode = new Map<string, Airport>();
  private readonly byName = new Map<string, Airport>();
  private readonly searchIndex: Array<{
    airport: Airport;
    ident: string;
    iata: string;
    name: string;
    municipality: string;
    country: string;
  }> = [];
  private readonly runwaysByAirport = new Map<string, Runway[]>();

  constructor() {
    for (const airport of this.airports) {
      const ident = airport.ident.toLowerCase();
      const iata = airport.iata.toLowerCase();
      const name = airport.name.toLowerCase();
      const municipality = airport.municipality.toLowerCase();
      const country = airport.country.toLowerCase();
      this.byCode.set(ident, airport);
      this.byCode.set(iata, airport);
      this.byName.set(name, airport);
      this.searchIndex.push({ airport, ident, iata, name, municipality, country });
    }
    for (const runway of this.runways) {
      const group = this.runwaysByAirport.get(runway.airportIdent) ?? [];
      group.push(runway);
      this.runwaysByAirport.set(runway.airportIdent, group);
    }
  }

  async load(onStatus?: (message: string) => void): Promise<void> {
    onStatus?.("Aurelia world loaded · 12 airports · procedural roads and terrain ready.");
  }

  async loadRunways(onStatus?: (message: string) => void): Promise<void> {
    onStatus?.("Built-in runway layout loaded.");
  }

  find(query: string): Airport | undefined {
    const q = query.trim().toLowerCase();
    if (!q) return undefined;
    return this.byCode.get(q) ?? this.byName.get(q);
  }

  search(query: string, limit = 80): Airport[] {
    const q = query.trim().toLowerCase();
    const safeLimit = Math.max(1, Math.floor(limit));
    if (!q) return safeLimit >= this.airports.length ? this.airports : this.airports.slice(0, safeLimit);
    const exact: Airport[] = [];
    const prefix: Airport[] = [];
    const textMatches: Airport[] = [];
    for (const item of this.searchIndex) {
      if (item.ident === q || item.iata === q) exact.push(item.airport);
      else if (item.ident.startsWith(q) || item.iata.startsWith(q)) {
        if (prefix.length < safeLimit) prefix.push(item.airport);
      } else if (
        item.name.toLowerCase().includes(q) ||
        item.municipality.toLowerCase().includes(q) ||
        item.country.toLowerCase() === q
      ) {
        if (textMatches.length < safeLimit) textMatches.push(item.airport);
      }
      if (exact.length >= safeLimit) break;
    }
    return [...exact, ...prefix, ...textMatches].slice(0, safeLimit);
  }

  runwaysFor(airport: Airport): Runway[] {
    return this.runwaysByAirport.get(airport.ident) ?? [];
  }
}

export function bearingBetween(a: Airport, b: Airport): number {
  const toRad = Math.PI / 180;
  const lat1 = a.latitude * toRad;
  const lat2 = b.latitude * toRad;
  const dLon = (b.longitude - a.longitude) * toRad;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

export function distanceNm(a: Airport, b: Airport): number {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const lat1 = a.latitude * rad;
  const lat2 = b.latitude * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2);
  return 3440.065 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

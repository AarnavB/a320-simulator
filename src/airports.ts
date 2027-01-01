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

const AIRPORTS_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv";
const RUNWAYS_URL = "https://davidmegginson.github.io/ourairports-data/runways.csv";

const fallbackAirports: Airport[] = [
  ["VIDP","Indira Gandhi International Airport","large_airport",28.5562,77.1000,777,"Delhi","IN","DEL"],
  ["VABB","Chhatrapati Shivaji Maharaj International Airport","large_airport",19.0896,72.8656,39,"Mumbai","IN","BOM"],
  ["VOBL","Kempegowda International Airport","large_airport",13.1986,77.7066,3000,"Bengaluru","IN","BLR"],
  ["VOMM","Chennai International Airport","large_airport",12.9941,80.1709,52,"Chennai","IN","MAA"],
  ["VOHS","Rajiv Gandhi International Airport","large_airport",17.2403,78.4294,1742,"Hyderabad","IN","HYD"],
  ["VOCI","Cochin International Airport","large_airport",10.1520,76.4019,39,"Kochi","IN","COK"],
  ["VOGO","Goa International Airport","medium_airport",15.3808,73.8314,184,"Dabolim","IN","GOI"],
  ["VILK","Chaudhary Charan Singh International Airport","medium_airport",26.7606,80.8893,404,"Lucknow","IN","LKO"],
  ["VTBS","Suvarnabhumi Airport","large_airport",13.6811,100.7473,5,"Bangkok","TH","BKK"],
  ["WSSS","Singapore Changi Airport","large_airport",1.3502,103.9940,22,"Singapore","SG","SIN"],
  ["OMDB","Dubai International Airport","large_airport",25.2532,55.3657,62,"Dubai","AE","DXB"],
  ["EGLL","Heathrow Airport","large_airport",51.4700,-0.4543,83,"London","GB","LHR"],
  ["LFPG","Charles de Gaulle International Airport","large_airport",49.0097,2.5479,392,"Paris","FR","CDG"],
  ["EDDF","Frankfurt Airport","large_airport",50.0379,8.5622,364,"Frankfurt","DE","FRA"],
  ["KJFK","John F Kennedy International Airport","large_airport",40.6413,-73.7781,13,"New York","US","JFK"],
  ["KLAX","Los Angeles International Airport","large_airport",33.9416,-118.4085,125,"Los Angeles","US","LAX"],
  ["KSFO","San Francisco International Airport","large_airport",37.6213,-122.3790,13,"San Francisco","US","SFO"],
  ["RJTT","Tokyo Haneda International Airport","large_airport",35.5494,139.7798,35,"Tokyo","JP","HND"],
  ["YSSY","Sydney Kingsford Smith International Airport","large_airport",-33.9399,151.1753,21,"Sydney","AU","SYD"],
  ["NZAA","Auckland International Airport","large_airport",-37.0082,174.7850,23,"Auckland","NZ","AKL"]
].map((a, i) => ({
  id: String(i + 1), ident: String(a[0]), name: String(a[1]), type: String(a[2]),
  latitude: Number(a[3]), longitude: Number(a[4]), elevationFt: Number(a[5]),
  municipality: String(a[6]), country: String(a[7]), iata: String(a[8])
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
    headers.forEach((h, i) => row[h] = cells[i] ?? "");
    return row;
  });
}

export class AirportRepository {
  airports: Airport[] = fallbackAirports;
  runways: Runway[] = [];
  source = "Built-in airport starter set";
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
    this.rebuildAirportIndexes();
  }

  private rebuildAirportIndexes(): void {
    this.byCode.clear();
    this.byName.clear();
    this.searchIndex.length = 0;
    for (const airport of this.airports) {
      const ident = airport.ident.toLowerCase();
      const iata = airport.iata.toLowerCase();
      const name = airport.name.toLowerCase();
      const municipality = airport.municipality.toLowerCase();
      const country = airport.country.toLowerCase();
      this.byCode.set(ident, airport);
      if (iata) this.byCode.set(iata, airport);
      this.byName.set(name, airport);
      this.searchIndex.push({ airport, ident, iata, name, municipality, country });
    }
  }

  private rebuildRunwayIndex(): void {
    this.runwaysByAirport.clear();
    for (const runway of this.runways) {
      const group = this.runwaysByAirport.get(runway.airportIdent) ?? [];
      group.push(runway);
      this.runwaysByAirport.set(runway.airportIdent, group);
    }
    for (const group of this.runwaysByAirport.values()) {
      group.sort((a, b) => b.lengthFt - a.lengthFt);
    }
  }

  private requestWorker(type: "airports" | "runways"): Promise<Airport[] | Runway[]> {
    if (typeof Worker === "undefined") {
      return this.loadDatasetOnMainThread(type);
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const worker = new Worker(new URL("./airport-data.worker.ts", import.meta.url), { type: "module" });
      const finish = (error?: Error, value?: Airport[] | Runway[]) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        worker.terminate();
        if (error) reject(error);
        else resolve(value ?? []);
      };
      const timeout = setTimeout(
        () => finish(new Error(`${type} data worker timed out`)),
        25000
      );

      worker.addEventListener("message", (event: MessageEvent<{
        type: "airports" | "runways" | "error";
        airports?: Airport[];
        runways?: Runway[];
        message?: string;
      }>) => {
        const result = event.data;
        if (result.type === "error") {
          finish(new Error(result.message || `${type} data could not be loaded`));
        } else if (result.type === "airports" && type === "airports") {
          finish(undefined, result.airports ?? []);
        } else if (result.type === "runways" && type === "runways") {
          finish(undefined, result.runways ?? []);
        } else {
          finish(new Error("Airport data worker returned an unexpected response"));
        }
      });
      worker.addEventListener("error", event => {
        finish(new Error(event.message || "Airport data worker failed"));
      });
      worker.postMessage({ type });
    });
  }

  private async loadDatasetOnMainThread(type: "airports" | "runways"): Promise<Airport[] | Runway[]> {
    const url = type === "airports" ? AIRPORTS_URL : RUNWAYS_URL;
    const response = await fetch(url, { cache: "force-cache" });
    if (!response.ok) throw new Error(`${type} dataset returned HTTP ${response.status}`);
    const rows = parseCsv(await response.text());
    if (type === "airports") {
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
        airport.ident && airport.name &&
        Number.isFinite(airport.latitude) && Number.isFinite(airport.longitude)
      );
    }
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

  private async loadAirportDataset(): Promise<Airport[]> {
    return await this.requestWorker("airports") as Airport[];
  }

  private async loadRunwayDataset(): Promise<Runway[]> {
    return await this.requestWorker("runways") as Runway[];
  }

  async load(onStatus?: (message: string) => void): Promise<void> {
    if (this.loading || this.source === "OurAirports public data") return;
    this.loading = true;
    onStatus?.("Loading the worldwide OurAirports directory…");
    try {
      const parsed = await this.loadAirportDataset();
      if (parsed.length > 1000) {
        this.airports = parsed;
        this.rebuildAirportIndexes();
        this.source = "OurAirports public data";
        onStatus?.(`Loaded ${parsed.length.toLocaleString()} airports and aerodromes.`);
      }
    } catch (error) {
      console.warn("OurAirports unavailable; using built-in worldwide sample.", error);
      onStatus?.("Worldwide data unavailable; built-in airport sample loaded.");
    } finally {
      this.loading = false;
    }
  }

  async loadRunways(onStatus?: (message: string) => void): Promise<void> {
    if (this.runways.length) return;
    try {
      onStatus?.("Loading runway identifiers and headings…");
      this.runways = await this.loadRunwayDataset();
      this.rebuildRunwayIndex();
    } catch (error) {
      console.warn("Runway data unavailable", error);
    }
  }

  find(query: string): Airport | undefined {
    const q = query.trim().toLowerCase();
    if (!q) return undefined;
    return this.byCode.get(q) ?? this.byName.get(q);
  }

  search(query: string, limit = 80): Airport[] {
    const q = query.trim().toLowerCase();
    const safeLimit = Math.max(1, Math.floor(limit));
    if (!q) return this.airports.slice(0, safeLimit);

    const exact: Airport[] = [];
    const prefix: Airport[] = [];
    const textMatches: Airport[] = [];

    // One indexed pass over pre-normalised strings; do not run several Array.filter()
    // scans or normalise every airport name again on each keystroke.
    for (const item of this.searchIndex) {
      if (item.ident === q || item.iata === q) {
        exact.push(item.airport);
      } else if (item.ident.startsWith(q) || item.iata.startsWith(q)) {
        if (prefix.length < safeLimit) prefix.push(item.airport);
      } else if (
        (item.name.includes(q) || item.municipality.includes(q) || item.country === q) &&
        textMatches.length < safeLimit
      ) {
        textMatches.push(item.airport);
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
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 3440.065 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
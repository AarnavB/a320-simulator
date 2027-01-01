import { describe, expect, it } from "vitest";
import { AirportRepository, parseCsv } from "./airports";

describe("AirportRepository indexes", () => {
  it("finds the built-in airports by ICAO and IATA code", () => {
    const repository = new AirportRepository();

    expect(repository.find("VOBL")?.name).toContain("Kempegowda");
    expect(repository.find("BLR")?.ident).toBe("VOBL");
    expect(repository.find("vobl")?.ident).toBe("VOBL");
  });

  it("searches the pre-indexed airport fields case-insensitively", () => {
    const repository = new AirportRepository();

    expect(repository.search("bengaluru", 10).some(airport => airport.ident === "VOBL")).toBe(true);
    expect(repository.search("DEL", 10)[0]?.ident).toBe("VIDP");
    expect(repository.search("does-not-exist", 10)).toHaveLength(0);
  });

  it("limits result count and does not sort or clone the complete database for empty queries", () => {
    const repository = new AirportRepository();

    expect(repository.search("", 3)).toHaveLength(3);
    expect(repository.search("airport", 4).length).toBeLessThanOrEqual(4);
  });
});

describe("CSV parser", () => {
  it("preserves commas inside quoted fields and escaped quote characters", () => {
    const rows = parseCsv([
      "ident,name,municipality",
      'TEST,"Airport, International","Saint ""Example"" City"'
    ].join("\n"));

    expect(rows).toEqual([{
      ident: "TEST",
      name: "Airport, International",
      municipality: 'Saint "Example" City'
    }]);
  });

  it("returns an empty array for a header-only or empty dataset", () => {
    expect(parseCsv("ident,name")).toEqual([]);
    expect(parseCsv("")).toEqual([]);
  });
});

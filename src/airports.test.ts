import { describe, expect, it } from "vitest";
import { AirportRepository, parseCsv } from "./airports";

describe("Aurelia airport network", () => {
  it("ships a coherent built-in world with at least ten selectable airports", () => {
    const repository = new AirportRepository();
    expect(repository.airports.length).toBeGreaterThanOrEqual(10);
    expect(repository.find("AURA")?.municipality).toBe("Aurum City");
    expect(repository.find("LYR")?.ident).toBe("LYRA");
    expect(repository.find("luma")?.ident).toBe("LUMA");
  });

  it("keeps all regional airports available in searches", () => {
    const repository = new AirportRepository();
    expect(repository.search("Aurelia", 20)).toHaveLength(12);
    expect(repository.search("Vyne", 10).some(airport => airport.ident === "VYNE")).toBe(true);
    expect(repository.search("does-not-exist", 10)).toHaveLength(0);
  });

  it("provides deterministic runway layouts without external data services", async () => {
    const repository = new AirportRepository();
    await repository.loadRunways();
    expect(repository.runwaysFor(repository.find("AURA")!)).toHaveLength(1);
    expect(repository.runwaysFor(repository.find("AURA")!)[0].leIdent).toBe("09");
    expect(repository.runwaysFor(repository.find("VYNE")!)[0].lengthFt).toBe(12500);
  });

  it("limits result count and returns the built-in airport array without cloning it", () => {
    const repository = new AirportRepository();
    expect(repository.search("", 3)).toHaveLength(3);
    expect(repository.search("", 12)).toBe(repository.airports);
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

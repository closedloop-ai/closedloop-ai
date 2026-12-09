import { describe, expect, it } from "vitest";
import {
  ALL_SESSION_COUNT_POPULATIONS,
  SESSION_COUNT_DATE_BASIS,
  SESSION_COUNT_POPULATION,
  SESSION_COUNT_POPULATION_SCOPE,
  type SessionCountPopulation,
} from "../session-count-population";
import { differingScopeAxes } from "../session-count-population-reconciliation";

const EXPECTED_DATE_BASIS = [
  { population: "sessionsInWindowOrg", dateBasis: "lastActivity" },
  { population: "sessionsInWindowThisDevice", dateBasis: "lastActivity" },
  { population: "localSessionCorpus", dateBasis: "notWindowed" },
  { population: "cloudSyncDeliveredSessions", dateBasis: "notWindowed" },
  { population: "cloudSyncInFlightSessions", dateBasis: "notWindowed" },
  { population: "settledImportSources", dateBasis: "notWindowed" },
  { population: "discoveredImportSources", dateBasis: "notWindowed" },
  { population: "maintenanceRebuildSessions", dateBasis: "notWindowed" },
] as const;

describe("ISS-10604: every population states which date column bounds it", () => {
  it.each(EXPECTED_DATE_BASIS)(
    "$population is windowed on $dateBasis",
    ({ population, dateBasis }) => {
      expect(
        SESSION_COUNT_POPULATION_SCOPE[population as SessionCountPopulation]
          .dateBasis
      ).toBe(dateBasis);
    }
  );

  it("answers for every registered population, so a new count cannot skip the axis", () => {
    const answered = new Set(
      EXPECTED_DATE_BASIS.map((row) => row.population as string)
    );
    for (const population of ALL_SESSION_COUNT_POPULATIONS) {
      expect(
        answered.has(population),
        `population "${population}" has no expected date basis in this fixture`
      ).toBe(true);
    }
    expect(answered.size).toBe(ALL_SESSION_COUNT_POPULATIONS.length);
  });

  it("gives a real column to exactly the windowed populations, and to no others", () => {
    for (const population of ALL_SESSION_COUNT_POPULATIONS) {
      const scope = SESSION_COUNT_POPULATION_SCOPE[population];
      const windowed = scope.time === "selectedWindow";
      expect(
        scope.dateBasis !== "notWindowed",
        `population "${population}" is time-scoped "${scope.time}" but its date basis is "${scope.dateBasis}"`
      ).toBe(windowed);
    }
  });

  it("registers one basis for every count it lists, and keeps both in the enum", () => {
    const registered = new Set<string>(
      ALL_SESSION_COUNT_POPULATIONS.map(
        (population) => SESSION_COUNT_POPULATION_SCOPE[population].dateBasis
      )
    );
    expect([...registered].sort()).toEqual(["lastActivity", "notWindowed"]);
    expect(Object.values(SESSION_COUNT_DATE_BASIS).sort()).toEqual([
      "lastActivity",
      "notWindowed",
      "started",
    ]);
  });

  it("names the axes a live pair genuinely differs on, in disclosure order", () => {
    expect(
      differingScopeAxes(
        SESSION_COUNT_POPULATION.SessionsInWindowOrg,
        SESSION_COUNT_POPULATION.SessionsInWindowThisDevice
      )
    ).toEqual(["owner", "device"]);
  });
});

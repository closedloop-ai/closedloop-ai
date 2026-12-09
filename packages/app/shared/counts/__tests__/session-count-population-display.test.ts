import { describe, expect, it } from "vitest";
import {
  ALL_SESSION_COUNT_POPULATIONS,
  SESSION_COUNT_DEVICE_SCOPE,
  SESSION_COUNT_OWNER_SCOPE,
  SESSION_COUNT_POPULATION_SCOPE,
  SESSION_COUNT_WORKSPACE_SCOPE,
  type SessionCountPopulation,
} from "../session-count-population";

const oppositeDevicePhrase = (device: string) =>
  device === SESSION_COUNT_DEVICE_SCOPE.ThisDevice
    ? SESSION_COUNT_DEVICE_SCOPE_PHRASES[
        SESSION_COUNT_DEVICE_SCOPE.AllSyncedDevices
      ]
    : SESSION_COUNT_DEVICE_SCOPE_PHRASES[SESSION_COUNT_DEVICE_SCOPE.ThisDevice];

const oppositeOwnerPhrase = (owner: string) =>
  owner === SESSION_COUNT_OWNER_SCOPE.CurrentUser
    ? SESSION_COUNT_OWNER_SCOPE_PHRASES[SESSION_COUNT_OWNER_SCOPE.Organization]
    : SESSION_COUNT_OWNER_SCOPE_PHRASES[SESSION_COUNT_OWNER_SCOPE.CurrentUser];

const oppositeWorkspacePhrase = (workspace: string) =>
  workspace === SESSION_COUNT_WORKSPACE_SCOPE.AllWorkspaces
    ? SESSION_COUNT_WORKSPACE_SCOPE_PHRASES[
        SESSION_COUNT_WORKSPACE_SCOPE.CurrentWorkspace
      ]
    : SESSION_COUNT_WORKSPACE_SCOPE_PHRASES[
        SESSION_COUNT_WORKSPACE_SCOPE.AllWorkspaces
      ];

import {
  describeSessionCountPopulation,
  describeSessionCountScope,
  SESSION_COUNT_DATE_BASIS_PHRASES,
  SESSION_COUNT_DEVICE_SCOPE_PHRASES,
  SESSION_COUNT_OWNER_SCOPE_PHRASES,
  SESSION_COUNT_POPULATION_LABELS,
  SESSION_COUNT_TIME_SCOPE_PHRASES,
  SESSION_COUNT_WORKSPACE_SCOPE_PHRASES,
} from "../session-count-population-display";

const EXPECTED_POPULATIONS = [
  "sessionsInWindowOrg",
  "sessionsInWindowThisDevice",
  "localSessionCorpus",
  "cloudSyncDeliveredSessions",
  "cloudSyncInFlightSessions",
  "settledImportSources",
  "discoveredImportSources",
  "maintenanceRebuildSessions",
] as const;

describe("session count population registry", () => {
  it("carries exactly the populations the product renders", () => {
    expect([...ALL_SESSION_COUNT_POPULATIONS].sort()).toEqual(
      [...EXPECTED_POPULATIONS].sort()
    );
  });

  it("gives every population a label and a scope record", () => {
    for (const population of EXPECTED_POPULATIONS) {
      const typed = population as SessionCountPopulation;
      expect(SESSION_COUNT_POPULATION_LABELS[typed]).toBeTruthy();
      expect(SESSION_COUNT_POPULATION_SCOPE[typed]).toBeDefined();
    }
  });
});

describe("ISS-8474 AC-1: every count names its population and its scope", () => {
  it("discloses the device, workspace and time scope of every population", () => {
    for (const population of EXPECTED_POPULATIONS) {
      const typed = population as SessionCountPopulation;
      const scope = SESSION_COUNT_POPULATION_SCOPE[typed];
      const disclosure = describeSessionCountScope(typed);

      expect(disclosure).toContain(
        SESSION_COUNT_DEVICE_SCOPE_PHRASES[scope.device]
      );
      expect(disclosure).toContain(
        SESSION_COUNT_WORKSPACE_SCOPE_PHRASES[scope.workspace]
      );
      expect(disclosure).toContain(
        SESSION_COUNT_TIME_SCOPE_PHRASES[scope.time]
      );
      expect(disclosure).toContain(
        SESSION_COUNT_OWNER_SCOPE_PHRASES[scope.owner]
      );
      expect(disclosure).toContain(
        SESSION_COUNT_DATE_BASIS_PHRASES[scope.dateBasis]
      );
      for (const basis of ["lastActivity", "started"] as const) {
        const expected = basis === scope.dateBasis;
        expect(
          disclosure.includes(SESSION_COUNT_DATE_BASIS_PHRASES[basis]),
          `${population} discloses "${SESSION_COUNT_DATE_BASIS_PHRASES[basis]}" but its date basis is "${scope.dateBasis}"`
        ).toBe(expected);
      }
      expect(disclosure).not.toContain(oppositeDevicePhrase(scope.device));
      expect(disclosure).not.toContain(oppositeOwnerPhrase(scope.owner));
      expect(disclosure).not.toContain(
        oppositeWorkspacePhrase(scope.workspace)
      );
    }
  });

  it("keeps every scope phrase distinct, within its axis and across all axes", () => {
    const everyPhrase = [
      ...Object.values(SESSION_COUNT_OWNER_SCOPE_PHRASES),
      ...Object.values(SESSION_COUNT_DEVICE_SCOPE_PHRASES),
      ...Object.values(SESSION_COUNT_WORKSPACE_SCOPE_PHRASES),
      ...Object.values(SESSION_COUNT_TIME_SCOPE_PHRASES),
      ...Object.entries(SESSION_COUNT_DATE_BASIS_PHRASES)
        .filter(([basis]) => basis !== "notWindowed")
        .map(([, phrase]) => phrase),
    ];
    for (const phrase of everyPhrase) {
      expect(phrase.trim().length).toBeGreaterThan(0);
    }
    expect(new Set(everyPhrase).size).toBe(everyPhrase.length);
    expect(SESSION_COUNT_DATE_BASIS_PHRASES.notWindowed).toBe("");
  });

  it("derives the disclosure from the scope record, so it cannot describe a scope the count lacks", () => {
    const org = describeSessionCountScope(
      "sessionsInWindowOrg" as SessionCountPopulation
    ).split(", ");
    const local = describeSessionCountScope(
      "localSessionCorpus" as SessionCountPopulation
    ).split(", ");
    const shared = org.filter((phrase, index) => phrase === local[index]);
    expect(shared.length).toBeLessThan(org.length);
  });
});

describe("ISS-8474 AC-2: no two populations share an indistinguishable label", () => {
  it("renders a distinct full disclosure for every population", () => {
    const seen = new Map<string, SessionCountPopulation>();
    for (const population of EXPECTED_POPULATIONS) {
      const typed = population as SessionCountPopulation;
      const rendered = describeSessionCountPopulation(typed);
      const collidedWith = seen.get(rendered);
      expect(
        collidedWith,
        `${population} renders the same disclosure as ${collidedWith}: "${rendered}"`
      ).toBeUndefined();
      seen.set(rendered, typed);
    }
    expect(seen.size).toBe(EXPECTED_POPULATIONS.length);
  });

  it("never gives two populations of DIFFERENT units the same bare label", () => {
    const labelsByUnit = new Map<string, string>();
    for (const population of EXPECTED_POPULATIONS) {
      const typed = population as SessionCountPopulation;
      const label = SESSION_COUNT_POPULATION_LABELS[typed];
      const unit = SESSION_COUNT_POPULATION_SCOPE[typed].unit;
      const priorUnit = labelsByUnit.get(label);
      if (priorUnit !== undefined) {
        expect(
          priorUnit,
          `label "${label}" is used for both a ${priorUnit} count and a ${unit} count`
        ).toBe(unit);
      }
      labelsByUnit.set(label, unit);
    }
  });

  it("counts the import harness row in a different unit from a session count", () => {
    const sessionUnit =
      SESSION_COUNT_POPULATION_SCOPE[
        "sessionsInWindowOrg" as SessionCountPopulation
      ].unit;
    for (const population of [
      "settledImportSources",
      "discoveredImportSources",
    ] as const) {
      const unit =
        SESSION_COUNT_POPULATION_SCOPE[population as SessionCountPopulation]
          .unit;
      expect(
        unit,
        `${population} must not be counted in the same unit as a session count`
      ).not.toBe(sessionUnit);
    }
  });

  it("detects a real collision between two DIFFERENT populations", () => {
    const left = "localSessionCorpus" as SessionCountPopulation;
    const right = "maintenanceRebuildSessions" as SessionCountPopulation;
    expect(SESSION_COUNT_POPULATION_SCOPE[left]).toEqual(
      SESSION_COUNT_POPULATION_SCOPE[right]
    );
    const sharedLabel = SESSION_COUNT_POPULATION_LABELS[left];
    const collided = [left, right].map(
      (population) =>
        `${sharedLabel} (${describeSessionCountScope(population)})`
    );
    expect(new Set(collided).size).toBe(1);
    expect(
      new Set(
        EXPECTED_POPULATIONS.map((population) =>
          describeSessionCountPopulation(population as SessionCountPopulation)
        )
      ).size
    ).toBe(EXPECTED_POPULATIONS.length);
  });
});

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import type { AuthAdapter, AuthSnapshot } from "../../auth/auth-adapter";
import { AuthAdapterProvider } from "../../auth/provider";
import {
  ALL_SESSION_COUNT_POPULATIONS,
  SESSION_COUNT_DEVICE_SCOPE,
  SESSION_COUNT_POPULATION,
  SESSION_COUNT_POPULATION_AUTH,
  SESSION_COUNT_POPULATION_SCOPE,
} from "../session-count-population";
import { differingScopeAxes } from "../session-count-population-reconciliation";
import { useSessionCountPopulation } from "../use-session-count-population";

describe("ISS-10619 AC-1: auth selects a population through the shared port", () => {
  it.each([
    SESSION_COUNT_POPULATION.SessionsInWindowThisDevice,
    SESSION_COUNT_POPULATION.SessionsInWindowOrg,
  ])("resolves %s locally while signed out", (population) => {
    const { result } = renderHook(() => useSessionCountPopulation(population), {
      wrapper: authWrapper(snapshot()),
    });

    expect(result.current).toBe(
      SESSION_COUNT_POPULATION.SessionsInWindowThisDevice
    );
  });

  it.each([
    SESSION_COUNT_POPULATION.SessionsInWindowThisDevice,
    SESSION_COUNT_POPULATION.SessionsInWindowOrg,
  ])("resolves %s to the org for a loaded signed-in identity", (population) => {
    const { result } = renderHook(() => useSessionCountPopulation(population), {
      wrapper: authWrapper(snapshot({ userId: "user-1", orgId: "org-1" })),
    });

    expect(result.current).toBe(SESSION_COUNT_POPULATION.SessionsInWindowOrg);
  });

  it.each([
    { isLoaded: false, userId: "user-1", orgId: "org-1" },
    { isLoaded: true, userId: "user-1", orgId: null },
    { isLoaded: true, userId: null, orgId: "org-1" },
  ])("waits for both identities and auth readiness: %j", (identity) => {
    const { result } = renderHook(
      () =>
        useSessionCountPopulation(SESSION_COUNT_POPULATION.SessionsInWindowOrg),
      { wrapper: authWrapper(snapshot(identity)) }
    );

    expect(result.current).toBe(
      SESSION_COUNT_POPULATION.SessionsInWindowThisDevice
    );
  });

  it("follows sign-in and sign-out without an auth boolean from the caller", () => {
    let current = snapshot();
    const adapter: AuthAdapter = { useAuthSnapshot: () => current };
    const { result, rerender } = renderHook(
      () =>
        useSessionCountPopulation(
          SESSION_COUNT_POPULATION.SessionsInWindowThisDevice
        ),
      { wrapper: providerWrapper(adapter) }
    );
    expect(result.current).toBe(
      SESSION_COUNT_POPULATION.SessionsInWindowThisDevice
    );

    current = snapshot({ userId: "user-1", orgId: "org-1" });
    rerender();
    expect(result.current).toBe(SESSION_COUNT_POPULATION.SessionsInWindowOrg);

    current = snapshot();
    rerender();
    expect(result.current).toBe(
      SESSION_COUNT_POPULATION.SessionsInWindowThisDevice
    );
  });
});

describe("ISS-10619 AC-2: every population declares its auth relationship", () => {
  it("covers every canonical population with a counterpart or a reason", () => {
    expect(Object.keys(SESSION_COUNT_POPULATION_AUTH).sort()).toEqual(
      [...ALL_SESSION_COUNT_POPULATIONS].sort()
    );
    for (const policy of Object.values(SESSION_COUNT_POPULATION_AUTH)) {
      if ("counterpart" in policy) {
        expect(ALL_SESSION_COUNT_POPULATIONS).toContain(policy.counterpart);
      } else {
        expect(policy.noOrganizationTwinReason.trim().length).toBeGreaterThan(
          0
        );
      }
    }
  });

  it("makes every pair reciprocal across only the owner and device axes", () => {
    for (const population of ALL_SESSION_COUNT_POPULATIONS) {
      const policy = SESSION_COUNT_POPULATION_AUTH[population];
      if ("counterpart" in policy) {
        expect(SESSION_COUNT_POPULATION_AUTH[policy.counterpart]).toEqual({
          counterpart: population,
        });
        expect(differingScopeAxes(population, policy.counterpart)).toEqual([
          "owner",
          "device",
        ]);
      } else {
        expect(SESSION_COUNT_POPULATION_SCOPE[population].device).toBe(
          SESSION_COUNT_DEVICE_SCOPE.ThisDevice
        );
      }
    }
  });
});

describe("ISS-10619 AC-3: operational and import populations keep their identity", () => {
  it.each([
    SESSION_COUNT_POPULATION.LocalSessionCorpus,
    SESSION_COUNT_POPULATION.CloudSyncDeliveredSessions,
    SESSION_COUNT_POPULATION.CloudSyncInFlightSessions,
    SESSION_COUNT_POPULATION.SettledImportSources,
    SESSION_COUNT_POPULATION.DiscoveredImportSources,
    SESSION_COUNT_POPULATION.MaintenanceRebuildSessions,
  ])("keeps %s device-scoped before and after sign-in", (population) => {
    let current = snapshot();
    const adapter: AuthAdapter = { useAuthSnapshot: () => current };
    const { result, rerender } = renderHook(
      () => useSessionCountPopulation(population),
      { wrapper: providerWrapper(adapter) }
    );
    expect(result.current).toBe(population);

    current = snapshot({ userId: "user-1", orgId: "org-1" });
    rerender();
    expect(result.current).toBe(population);
  });
});

function snapshot(identity: Partial<AuthSnapshot> = {}): AuthSnapshot {
  return {
    isLoaded: true,
    userId: null,
    orgId: null,
    getToken: () => Promise.resolve(null),
    ...identity,
  };
}

function providerWrapper(adapter: AuthAdapter) {
  return ({ children }: { children: ReactNode }) => (
    <AuthAdapterProvider adapter={adapter}>{children}</AuthAdapterProvider>
  );
}

function authWrapper(identity: AuthSnapshot) {
  return providerWrapper({ useAuthSnapshot: () => identity });
}

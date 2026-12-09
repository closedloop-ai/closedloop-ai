import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";
import {
  resolveAlwaysAvailableCardsLoading,
  resolveAlwaysAvailableSource,
} from "../sessions-always-available-cards";

const CLOUD = createAgentSessionUsageSummaryFixture(
  AgentSessionViewerScope.Organization,
  { totalSessions: 3 }
);
const LOCAL = createAgentSessionUsageSummaryFixture(
  AgentSessionViewerScope.Organization,
  { totalSessions: 7 }
);

const LOADING_BASE = {
  alwaysAvailableLoading: false,
  transientRecovering: false,
  isError: false,
  isLocalError: false,
  usage: CLOUD,
  honestLoadingEnabled: false,
};

describe("resolveAlwaysAvailableCardsLoading", () => {
  it("does not load on a healthy settled cloud read", () => {
    expect(resolveAlwaysAvailableCardsLoading(LOADING_BASE)).toBe(false);
  });

  it("loads while a transient error is recovering", () => {
    expect(
      resolveAlwaysAvailableCardsLoading({
        ...LOADING_BASE,
        transientRecovering: true,
      })
    ).toBe(true);
  });

  it("a local error stops the transient skeleton when the flag is off", () => {
    expect(
      resolveAlwaysAvailableCardsLoading({
        ...LOADING_BASE,
        transientRecovering: true,
        isLocalError: true,
      })
    ).toBe(false);
  });

  it("with the flag on, a local error off the fallback path does not stop the skeleton", () => {
    expect(
      resolveAlwaysAvailableCardsLoading({
        ...LOADING_BASE,
        honestLoadingEnabled: true,
        transientRecovering: true,
        isLocalError: true,
      })
    ).toBe(true);
  });

  it("with the flag on, a local error on the cloud-failure path dashes", () => {
    expect(
      resolveAlwaysAvailableCardsLoading({
        ...LOADING_BASE,
        honestLoadingEnabled: true,
        alwaysAvailableLoading: true,
        isError: true,
        isLocalError: true,
        usage: undefined,
      })
    ).toBe(false);
  });

  it("with the flag on, loads while the cloud read has not arrived", () => {
    const pending = { ...LOADING_BASE, usage: undefined };
    expect(
      resolveAlwaysAvailableCardsLoading({
        ...pending,
        honestLoadingEnabled: true,
      })
    ).toBe(true);
    expect(resolveAlwaysAvailableCardsLoading(pending)).toBe(false);
  });

  it("with the flag on, a failed cloud read with no local load pending does not load", () => {
    expect(
      resolveAlwaysAvailableCardsLoading({
        ...LOADING_BASE,
        honestLoadingEnabled: true,
        isError: true,
        usage: undefined,
      })
    ).toBe(false);
  });

  it("loads the local fallback only on the cloud-failure path", () => {
    const failed = {
      ...LOADING_BASE,
      alwaysAvailableLoading: true,
      isError: true,
      usage: undefined,
    };
    expect(resolveAlwaysAvailableCardsLoading(failed)).toBe(true);
    expect(
      resolveAlwaysAvailableCardsLoading({ ...failed, usage: CLOUD })
    ).toBe(false);
    expect(
      resolveAlwaysAvailableCardsLoading({ ...failed, isError: false })
    ).toBe(false);
  });
});

describe("resolveAlwaysAvailableSource", () => {
  const BASE = {
    alwaysAvailableLoading: false,
    isError: false,
    isLocalError: false,
    localUsage: LOCAL,
    usage: CLOUD,
  };

  it("reports the cloud read when it did not fail", () => {
    expect(resolveAlwaysAvailableSource(BASE)).toEqual({
      alwaysAvailableError: false,
      alwaysAvailableUsage: CLOUD,
      onLocalFallbackPath: false,
      useLocalFallback: false,
    });
  });

  it("keeps cloud usage and error when cloud errored but still has totals", () => {
    expect(resolveAlwaysAvailableSource({ ...BASE, isError: true })).toEqual({
      alwaysAvailableError: true,
      alwaysAvailableUsage: CLOUD,
      onLocalFallbackPath: false,
      useLocalFallback: false,
    });
  });

  it("falls back to local usage when the cloud read failed", () => {
    expect(
      resolveAlwaysAvailableSource({ ...BASE, isError: true, usage: undefined })
    ).toEqual({
      alwaysAvailableError: false,
      alwaysAvailableUsage: LOCAL,
      onLocalFallbackPath: true,
      useLocalFallback: true,
    });
  });

  it("takes the local error when local failed with no local usage", () => {
    expect(
      resolveAlwaysAvailableSource({
        ...BASE,
        isError: true,
        isLocalError: true,
        localUsage: undefined,
        usage: undefined,
      })
    ).toEqual({
      alwaysAvailableError: true,
      alwaysAvailableUsage: undefined,
      onLocalFallbackPath: true,
      useLocalFallback: true,
    });
  });

  it("is on the fallback path while pending, without using the fallback yet", () => {
    expect(
      resolveAlwaysAvailableSource({
        ...BASE,
        alwaysAvailableLoading: true,
        isError: true,
        localUsage: undefined,
        usage: undefined,
      })
    ).toEqual({
      alwaysAvailableError: false,
      alwaysAvailableUsage: undefined,
      onLocalFallbackPath: true,
      useLocalFallback: false,
    });
  });

  it("reports the cloud error when there is no local signal", () => {
    expect(
      resolveAlwaysAvailableSource({
        ...BASE,
        isError: true,
        localUsage: undefined,
        usage: undefined,
      })
    ).toEqual({
      alwaysAvailableError: true,
      alwaysAvailableUsage: undefined,
      onLocalFallbackPath: false,
      useLocalFallback: false,
    });
  });
});

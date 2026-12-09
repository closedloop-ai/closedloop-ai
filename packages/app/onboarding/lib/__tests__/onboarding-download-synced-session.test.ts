/**
 * ISS-14953 (PRD-856 A1.1): the Web download step's forward move for a first
 * user waits for a synced SESSION. The installer click is still accepted, so the
 * server can record it, but the run stays on the step.
 */

import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import {
  KnownFlag,
  type OnboardingContext,
  OnboardingHost,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { describe, expect, it } from "vitest";
import {
  awaitsSyncedSession,
  transitionOnboarding,
} from "../onboarding-transitions";
import { context, move, stateAt } from "./onboarding-transitions-test-helpers";

const DOWNLOAD = { type: OnboardingEvent.DownloadDesktopApp } as const;

function webContext(overrides: Partial<OnboardingContext>): OnboardingContext {
  return context({
    host: OnboardingHost.Web,
    membership: OrganizationMembership.FirstUser,
    organizationActive: KnownFlag.Yes,
    githubConnected: true,
    downloadSyncHold: true,
    ...overrides,
  });
}

function downloadState() {
  return stateAt(OnboardingPhase.DownloadDesktop, {
    history: [OnboardingPhase.Welcome, OnboardingPhase.InviteTeam],
    organizationEstablished: true,
  });
}

describe("transitionFromDownloadDesktop for a first user", () => {
  it.each([KnownFlag.No, KnownFlag.Unknown])(
    "accepts DownloadDesktopApp and stays on the step while the session measure is %s",
    (measure) => {
      const state = downloadState();

      const result = transitionOnboarding(
        state,
        DOWNLOAD,
        webContext({ organizationHasSyncedSessionData: measure })
      );

      expect(result).toEqual({ status: "moved", state });
    }
  );

  it("leaves the step once a session has synced", () => {
    const settled = move(
      downloadState(),
      DOWNLOAD,
      webContext({ organizationHasSyncedSessionData: KnownFlag.Yes })
    );

    expect(settled.phase).toBe(OnboardingPhase.DashboardAvailable);
  });
});

describe("transitionFromDownloadDesktop for existing members and the runs the hold does not cover", () => {
  it.each([KnownFlag.No, KnownFlag.Unknown])(
    "holds an existing member on the step when the measure is %s",
    (measure) => {
      const held = move(
        downloadState(),
        DOWNLOAD,
        webContext({
          membership: OrganizationMembership.ExistingMember,
          organizationHasSyncedSessionData: measure,
        })
      );

      expect(held.phase).toBe(OnboardingPhase.DownloadDesktop);
    }
  );

  it("lets an existing member leave once a session has synced", () => {
    const settled = move(
      downloadState(),
      DOWNLOAD,
      webContext({
        membership: OrganizationMembership.ExistingMember,
        organizationHasSyncedSessionData: KnownFlag.Yes,
      })
    );

    expect(settled.phase).toBe(OnboardingPhase.DashboardAvailable);
  });

  it("lets a reader whose own Desktop has synced leave with no session", () => {
    const settled = move(
      downloadState(),
      DOWNLOAD,
      webContext({
        desktopSyncSucceeded: true,
        organizationHasSyncedSessionData: KnownFlag.No,
      })
    );

    expect(settled.phase).toBe(OnboardingPhase.DashboardAvailable);
  });

  it("keeps a resumed step's exit unchanged", () => {
    const settled = move(
      stateAt(OnboardingPhase.DownloadDesktop, {
        history: [OnboardingPhase.DashboardAvailable],
        resuming: true,
        organizationEstablished: true,
      }),
      DOWNLOAD,
      webContext({ organizationHasSyncedSessionData: KnownFlag.No })
    );

    expect(settled.phase).toBe(OnboardingPhase.DashboardAvailable);
  });

  it("keeps a Desktop-hosted run unchanged", () => {
    const settled = move(
      downloadState(),
      DOWNLOAD,
      webContext({
        host: OnboardingHost.Desktop,
        organizationHasSyncedSessionData: KnownFlag.No,
      })
    );

    expect(settled.phase).toBe(OnboardingPhase.DashboardAvailable);
  });
});

describe("awaitsSyncedSession", () => {
  it("releases when the reader's own Desktop has synced", () => {
    expect(
      awaitsSyncedSession(
        { resuming: false },
        {
          desktopSyncSucceeded: true,
          downloadSyncHold: true,
          organizationHasSyncedSessionData: KnownFlag.No,
        }
      )
    ).toBe(false);
  });

  it("holds until the session measure is Yes", () => {
    const state = { resuming: false };

    expect(
      awaitsSyncedSession(state, {
        downloadSyncHold: true,
        organizationHasSyncedSessionData: KnownFlag.No,
      })
    ).toBe(true);
    expect(
      awaitsSyncedSession(state, {
        downloadSyncHold: true,
        organizationHasSyncedSessionData: KnownFlag.Yes,
      })
    ).toBe(false);
  });

  it("holds nothing when the server reports no downloadSyncHold (flag off or older server)", () => {
    expect(
      awaitsSyncedSession(
        { resuming: false },
        { organizationHasSyncedSessionData: KnownFlag.No }
      )
    ).toBe(false);
  });
});

describe("transitionFromDownloadDesktop without downloadSyncHold", () => {
  it.each([KnownFlag.No, KnownFlag.Unknown])(
    "leaves the step when the measure is %s",
    (measure) => {
      const settled = move(
        downloadState(),
        DOWNLOAD,
        webContext({
          downloadSyncHold: undefined,
          organizationHasSyncedSessionData: measure,
        })
      );

      expect(settled.phase).toBe(OnboardingPhase.DashboardAvailable);
    }
  );
});

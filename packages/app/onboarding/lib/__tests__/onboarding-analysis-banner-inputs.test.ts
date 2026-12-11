import {
  OnboardingPhase,
  type OnboardingPhase as OnboardingPhaseValue,
} from "@repo/api/src/types/onboarding-phase";
import { describe, expect, it } from "vitest";
import {
  type OnboardingAnalysisProgress,
  OnboardingAnalysisProgressStatus,
  type OnboardingSessionDiscovery,
  type OnboardingSessionSource,
} from "../../components/guided-onboarding-data";
import {
  deriveAnalysisBannerInputs,
  isAnalysisStatusPhase,
  OnboardingRunStanding,
  resolveAnalysisBannerInputs,
} from "../onboarding-analysis-banner-inputs";

const RUNNING: OnboardingAnalysisProgress = {
  percent: 40,
  status: OnboardingAnalysisProgressStatus.Measured,
};

const MEASURED_DISCOVERY: OnboardingSessionDiscovery = {
  estimate: { status: "unknown" },
  logBytes: null,
  sessionsAnalyzed: 120,
  sessionsFound: 300,
  sources: [],
  status: "measured",
};

const EXPECTED_ANALYSIS_PHASE = {
  [OnboardingPhase.Welcome]: false,
  [OnboardingPhase.SessionDiscovery]: false,
  [OnboardingPhase.Account]: true,
  [OnboardingPhase.CreateOrganization]: true,
  [OnboardingPhase.ChooseOrganization]: true,
  [OnboardingPhase.SyncPolicy]: true,
  [OnboardingPhase.DownloadDesktop]: false,
  [OnboardingPhase.InviteTeam]: true,
  [OnboardingPhase.ConnectGitHub]: true,
  [OnboardingPhase.DashboardAvailable]: true,
  [OnboardingPhase.DashboardTour]: true,
  [OnboardingPhase.Ready]: true,
} as const satisfies Record<OnboardingPhaseValue, boolean>;

function derive(
  overrides: Partial<Parameters<typeof deriveAnalysisBannerInputs>[0]> = {}
) {
  return deriveAnalysisBannerInputs({
    discovery: MEASURED_DISCOVERY,
    phase: OnboardingPhase.Ready,
    progress: RUNNING,
    settled: false,
    ...overrides,
  });
}

describe("deriveAnalysisBannerInputs", () => {
  it("classifies every onboarding phase, the two the prototype never reached included", () => {
    for (const [phase, expected] of Object.entries(EXPECTED_ANALYSIS_PHASE) as [
      OnboardingPhaseValue,
      boolean,
    ][]) {
      expect([phase, isAnalysisStatusPhase(phase)]).toEqual([phase, expected]);
      expect([phase, derive({ phase }).active]).toEqual([phase, expected]);
    }
  });

  it("stays inactive before a run has been read at all", () => {
    expect(derive({ phase: undefined }).active).toBe(false);
  });

  it("withdraws the bar once the host's import settles, even below 100%", () => {
    expect(derive({ settled: true }).active).toBe(false);
    expect(derive({ settled: false }).active).toBe(true);
  });

  it("withdraws the bar at 100% and keeps it just below", () => {
    expect(derive({ progress: { ...RUNNING, percent: 100 } }).active).toBe(
      false
    );
    expect(derive({ progress: { ...RUNNING, percent: 99.9 } }).active).toBe(
      true
    );
  });

  it("treats an unmeasured percentage as inactive rather than a sweeping claim", () => {
    const inputs = derive({
      progress: { status: OnboardingAnalysisProgressStatus.Unknown },
    });
    expect(inputs.active).toBe(false);
    expect(inputs.percent).toBeNull();
  });

  it("waits for the analyzed count wherever discovery counted sessions", () => {
    expect(
      derive({ discovery: { ...MEASURED_DISCOVERY, sessionsAnalyzed: null } })
        .active
    ).toBe(false);
    expect(derive({ discovery: { status: "unknown" } }).active).toBe(false);
    expect(
      derive({
        discovery: {
          ...MEASURED_DISCOVERY,
          logBytes: null,
          sessionsAnalyzed: null,
          sessionsFound: null,
        },
      }).active
    ).toBe(false);
  });

  it("goes active without a counter where discovery counts no sessions", () => {
    expect(
      derive({
        discovery: {
          ...MEASURED_DISCOVERY,
          logBytes: 0,
          sessionsAnalyzed: null,
          sessionsFound: null,
        },
      })
    ).toMatchObject({ active: true, analyzed: null, found: null });
  });

  it("carries the measured counts through and never defaults an absent one", () => {
    expect(derive()).toMatchObject({
      analyzed: 120,
      found: 300,
      percent: 40,
    });
    expect(
      derive({
        discovery: {
          ...MEASURED_DISCOVERY,
          sessionsAnalyzed: null,
          sessionsFound: null,
        },
      })
    ).toMatchObject({ analyzed: null, found: null });
    expect(derive({ discovery: { status: "unknown" } })).toMatchObject({
      analyzed: null,
      found: null,
    });
  });

  it("keeps a measured zero distinct from an unmeasured count", () => {
    expect(
      derive({ discovery: { ...MEASURED_DISCOVERY, sessionsAnalyzed: 0 } })
        .analyzed
    ).toBe(0);
  });

  it("withholds both counts when a source's analyzed count overshoots its found count", () => {
    const inputs = derive({
      discovery: {
        ...MEASURED_DISCOVERY,
        sessionsAnalyzed: 2443,
        sessionsFound: 940,
        sources: [detectedSource(2443, 940)],
      },
    });

    expect(inputs).toMatchObject({ analyzed: null, found: null });
    expect(inputs.percent).toBe(40);
  });

  it("withholds both counts for a per-source overshoot that the two totals hide", () => {
    expect(
      derive({
        discovery: {
          ...MEASURED_DISCOVERY,
          sessionsAnalyzed: 2443,
          sessionsFound: 5940,
          sources: [detectedSource(2443, 940), detectedSource(0, 5000)],
        },
      })
    ).toMatchObject({ analyzed: null, found: null });
  });

  it("states both counts when every source's analyzed count fits", () => {
    expect(
      derive({
        discovery: {
          ...MEASURED_DISCOVERY,
          sessionsAnalyzed: 500,
          sessionsFound: 940,
          sources: [detectedSource(500, 940)],
        },
      })
    ).toMatchObject({ analyzed: 500, found: 940 });
  });
});

describe("resolveAnalysisBannerInputs", () => {
  const OVERRIDE = {
    active: true,
    analyzed: 545,
    found: 7974,
    label: "Processing agent history",
    percent: 6,
  };

  function resolve(
    phase: OnboardingPhase | undefined,
    override = OVERRIDE,
    history: OnboardingPhase[] = [],
    runStanding: OnboardingRunStanding = OnboardingRunStanding.Read
  ) {
    return resolveAnalysisBannerInputs({
      discovery: MEASURED_DISCOVERY,
      history,
      override,
      phase,
      progress: RUNNING,
      runStanding,
      settled: false,
    });
  }

  it("suppresses an active host override during welcome", () => {
    const resolved = resolve(OnboardingPhase.Welcome);
    expect(resolved).toMatchObject({ active: false });
    expect(resolved).not.toHaveProperty("label");
  });

  it.each([true, false])(
    "hides early sync progress before Discovery, with host active=%s",
    (active) => {
      expect(
        resolve(OnboardingPhase.SyncPolicy, { ...OVERRIDE, active }, [
          OnboardingPhase.Welcome,
        ])
      ).toMatchObject({ active: false });
    }
  );

  it.each([true, false])(
    "shows late sync progress after Discovery, with host active=%s",
    (active) => {
      expect(
        resolve(OnboardingPhase.SyncPolicy, { ...OVERRIDE, active }, [
          OnboardingPhase.Welcome,
          OnboardingPhase.SessionDiscovery,
          OnboardingPhase.Account,
          OnboardingPhase.CreateOrganization,
        ])
      ).toMatchObject({ active: true });
    }
  );

  it("hands the host override through on a phase that shows the bar", () => {
    expect(resolve(OnboardingPhase.Account)).toBe(OVERRIDE);
  });

  it("hides ambient progress until Continue leaves session discovery", () => {
    expect(resolve(OnboardingPhase.SessionDiscovery)).toMatchObject({
      active: false,
    });
    expect(resolve(OnboardingPhase.Account)).toBe(OVERRIDE);
  });

  it("hands the host override through once no run holds a phase", () => {
    expect(resolve(undefined)).toBe(OVERRIDE);
  });

  it("suppresses an active host override while the run is unread", () => {
    const resolved = resolve(
      undefined,
      OVERRIDE,
      [],
      OnboardingRunStanding.Unread
    );
    expect(resolved).toMatchObject({ active: false });
    expect(resolved).not.toHaveProperty("label");
  });

  it("hands the host override through once the run is known absent", () => {
    expect(resolve(undefined, OVERRIDE, [], OnboardingRunStanding.Absent)).toBe(
      OVERRIDE
    );
  });

  it("suppresses the derived bar while the run is unread", () => {
    expect(
      resolve(
        OnboardingPhase.Account,
        { ...OVERRIDE, active: false },
        [],
        OnboardingRunStanding.Unread
      )
    ).toMatchObject({ active: false });
  });

  it("falls back to the derived inputs when the host reports no pass", () => {
    expect(
      resolve(OnboardingPhase.Account, { ...OVERRIDE, active: false })
    ).toMatchObject({ active: true, analyzed: 120, found: 300 });
  });

  it("keeps the host's own frame through its exit when the derived pass is not on screen", () => {
    const syncExit = { active: false, analyzed: 10, found: 10, percent: 100 };
    expect(
      resolveAnalysisBannerInputs({
        discovery: MEASURED_DISCOVERY,
        history: [],
        override: syncExit,
        phase: OnboardingPhase.Account,
        progress: RUNNING,
        settled: true,
      })
    ).toBe(syncExit);
  });

  it("lets the derived frame close the bar when the host override states nothing", () => {
    expect(
      resolveAnalysisBannerInputs({
        discovery: MEASURED_DISCOVERY,
        history: [],
        override: { active: false, analyzed: null, found: null, percent: null },
        phase: OnboardingPhase.Account,
        progress: RUNNING,
        settled: true,
      })
    ).toMatchObject({ active: false, analyzed: 120, found: 300 });
  });
});

function detectedSource(
  analyzed: number,
  found: number
): OnboardingSessionSource {
  return {
    detection: { analyzed, found, status: "detected" },
    harness: `harness-${found}`,
    label: `Label:${found}`,
  };
}

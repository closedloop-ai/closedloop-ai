// @vitest-environment jsdom

import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { ONBOARDING_SOURCE_RATIO_UNAVAILABLE_FLAG_KEY } from "@repo/api/src/types/onboarding-source-ratio-unavailable-flag";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../shared/feature-flags/static-feature-flag-adapter";
import {
  FIXTURE_OVERSHOT_SOURCE,
  FIXTURE_WITHHELD_RATIO_DISCOVERY,
} from "../../lib/guided-onboarding-fixtures";
import {
  ANALYZED_UNAVAILABLE_LABEL,
  EXPLAINED_STATUS_CLASS,
  RATIO_UNAVAILABLE_LABEL,
  SHIPPED_STATUS_CLASS,
} from "../guided-onboarding-analysis-step";
import {
  OnboardingAnalysisEstimateStatus,
  OnboardingAnalysisProgressStatus,
  type OnboardingSessionDiscovery,
} from "../guided-onboarding-data";
import { GuidedOnboardingDialog } from "../guided-onboarding-dialog";

const CLAUDE_BAR_PROGRESS = "Claude Code import progress";
const CLAUDE_BAR_UNAVAILABLE = "Claude Code percentage unavailable";
const CLAUDE_BAR_COUNT_UNAVAILABLE = "Claude Code analyzed count unavailable";
const CODEX_BAR_PROGRESS = "Codex import progress";
const CURSOR_BAR_PROGRESS = "Cursor import progress";
const OVERALL_BAR = "Overall import progress";
const DETECTED_GLYPH = "svg.lucide-circle";
const OVERSHOT_ROW_COUNTS = /68 found\s*·\s*72 analyzed/;
const MEASURED_ROW_COUNTS = /7,781 found\s*·\s*7,744 analyzed/;
const UNUSABLE_ROW_COUNTS = /68 found\s*·\s*Analyzed count unavailable/;
const SHEEN = "[data-slot='progress-sheen']";
const WITHHELD_GLYPH = "svg.lucide-circle-slash";

describe("a source row whose analyzed count overshoots its found count", () => {
  it("names the unavailable percentage, keeps both counts, and leaves its measurable siblings alone", () => {
    renderDiscovery({ enabled: true, discovery: MIXED_SOURCES });

    const claude = screen.getByRole("progressbar", {
      name: CLAUDE_BAR_UNAVAILABLE,
    });
    expect(screen.getByText(OVERSHOT_ROW_COUNTS).textContent).toContain(
      RATIO_UNAVAILABLE_LABEL
    );
    expect(
      screen.queryByRole("progressbar", { name: CLAUDE_BAR_PROGRESS })
    ).toBeNull();
    expect(claude.querySelector(SHEEN)).toBeNull();
    expect(rowOf(claude).querySelector(WITHHELD_GLYPH)).not.toBeNull();

    const codex = screen.getByRole("progressbar", { name: CODEX_BAR_PROGRESS });
    expect(codex.getAttribute("data-state")).not.toBe("indeterminate");
    expect(codex.getAttribute("aria-valuenow")).toBe("99");
    expect(screen.getByText(MEASURED_ROW_COUNTS).textContent).not.toContain(
      RATIO_UNAVAILABLE_LABEL
    );
    expect(rowOf(codex).querySelector(WITHHELD_GLYPH)).toBeNull();

    const cursor = screen.getByRole("progressbar", {
      name: CURSOR_BAR_PROGRESS,
    });
    expect(cursor.getAttribute("aria-valuenow")).toBe("100");
    expect(rowOf(cursor).querySelector(WITHHELD_GLYPH)).toBeNull();

    expect(sourceBarNames()).toEqual([
      CLAUDE_BAR_UNAVAILABLE,
      CODEX_BAR_PROGRESS,
      CURSOR_BAR_PROGRESS,
    ]);
  });

  it("still sweeps a source whose analyzed count is merely unread, and says nothing unavailable about it", () => {
    renderDiscovery({ enabled: true, discovery: UNREAD_SOURCES });

    const claude = screen.getByRole("progressbar", {
      name: CLAUDE_BAR_PROGRESS,
    });
    expect(claude.querySelector(SHEEN)).not.toBeNull();
    expect(rowOf(claude).querySelector(WITHHELD_GLYPH)).toBeNull();
    expect(screen.queryByText(RATIO_UNAVAILABLE_LABEL)).toBeNull();
    expect(
      screen.queryByRole("progressbar", { name: CLAUDE_BAR_UNAVAILABLE })
    ).toBeNull();
  });

  it("presents the settled state on the FIRST paint of a rehydrated launch, with no update to arrive", () => {
    renderDiscovery({ enabled: true, discovery: RESTORED_OVERSHOOT });

    const claude = screen.getByRole("progressbar", {
      name: CLAUDE_BAR_UNAVAILABLE,
    });
    expect(claude.querySelector(SHEEN)).toBeNull();
    expect(rowOf(claude).querySelector(WITHHELD_GLYPH)).not.toBeNull();
    expect(screen.getByText(OVERSHOT_ROW_COUNTS).textContent).toContain(
      RATIO_UNAVAILABLE_LABEL
    );
    expect(
      screen.queryByRole("progressbar", { name: CLAUDE_BAR_PROGRESS })
    ).toBeNull();
  });

  it("names the shortfall the row actually states when the analyzed count went with it", () => {
    renderDiscovery({ enabled: true, discovery: UNUSABLE_READ });

    const claude = screen.getByRole("progressbar", {
      name: CLAUDE_BAR_COUNT_UNAVAILABLE,
    });
    expect(claude.querySelector(SHEEN)).toBeNull();
    expect(rowOf(claude).querySelector(WITHHELD_GLYPH)).not.toBeNull();
    expect(screen.getByText(UNUSABLE_ROW_COUNTS).textContent).toContain(
      ANALYZED_UNAVAILABLE_LABEL
    );
    expect(screen.queryByText(RATIO_UNAVAILABLE_LABEL)).toBeNull();
    expect(
      screen.queryByRole("progressbar", { name: CLAUDE_BAR_UNAVAILABLE })
    ).toBeNull();
  });

  it("renders exactly what shipped while the gate is closed", () => {
    renderDiscovery({ enabled: false, discovery: MIXED_SOURCES });

    const claude = screen.getByRole("progressbar", {
      name: CLAUDE_BAR_PROGRESS,
    });
    const status = screen.getByText(OVERSHOT_ROW_COUNTS);
    expect(status.textContent).not.toContain(RATIO_UNAVAILABLE_LABEL);
    expect(rowOf(claude).querySelector(WITHHELD_GLYPH)).toBeNull();
    expect(
      screen.queryByRole("progressbar", { name: CLAUDE_BAR_UNAVAILABLE })
    ).toBeNull();
    expect(rowOf(claude).querySelector(DETECTED_GLYPH)).not.toBeNull();
    expect(status.className).toBe(SHIPPED_STATUS_CLASS);
    expect(status.className).not.toBe(EXPLAINED_STATUS_CLASS);
    expect(sourceBarNames()).toEqual([
      CLAUDE_BAR_PROGRESS,
      CODEX_BAR_PROGRESS,
      CURSOR_BAR_PROGRESS,
    ]);
  });
});

const MIXED_SOURCES = FIXTURE_WITHHELD_RATIO_DISCOVERY;

const UNREAD_SOURCES: OnboardingSessionDiscovery = {
  estimate: { status: OnboardingAnalysisEstimateStatus.Calculating },
  logBytes: 8192,
  sessionsAnalyzed: null,
  sessionsFound: 68,
  sources: [
    {
      detection: { analyzed: null, found: 68, status: "detected" },
      harness: "claude",
      label: "Claude Code",
    },
  ],
  status: "measured",
};

const RESTORED_OVERSHOOT: OnboardingSessionDiscovery = {
  estimate: { status: OnboardingAnalysisEstimateStatus.Complete },
  logBytes: 8192,
  sessionsAnalyzed: 72,
  sessionsFound: 68,
  sources: [FIXTURE_OVERSHOT_SOURCE],
  status: "measured",
};

const UNUSABLE_READ: OnboardingSessionDiscovery = {
  estimate: { status: OnboardingAnalysisEstimateStatus.Complete },
  logBytes: 8192,
  sessionsAnalyzed: null,
  sessionsFound: 68,
  sources: [
    {
      detection: {
        analyzed: null,
        analyzedWithheld: true,
        found: 68,
        status: "detected",
      },
      harness: "claude",
      label: "Claude Code",
    },
  ],
  status: "measured",
};

function sourceBarNames(): string[] {
  return screen
    .getAllByRole("progressbar")
    .map((bar) => bar.getAttribute("aria-label") ?? "")
    .filter((name) => name !== OVERALL_BAR);
}

function rowOf(bar: HTMLElement): HTMLElement {
  const row = bar.parentElement;
  if (row === null) {
    throw new Error("source bar is not inside a row");
  }
  return row;
}

function renderDiscovery({
  discovery,
  enabled,
}: {
  discovery: OnboardingSessionDiscovery;
  enabled: boolean;
}) {
  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: enabled
          ? [ONBOARDING_SOURCE_RATIO_UNAVAILABLE_FLAG_KEY]
          : [],
      })}
    >
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        discovery={discovery}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.SessionDiscovery}
        progress={{
          percent: 99,
          status: OnboardingAnalysisProgressStatus.Measured,
        }}
      />
    </FeatureFlagAdapterProvider>
  );
}

const DOWNLOAD_HREFS = {
  linux: "https://downloads.test/Closedloop.AppImage",
  mac: "https://downloads.test/Closedloop-universal.dmg",
  windows: "https://downloads.test/Closedloop-Setup.exe",
} as const;

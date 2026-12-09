// @vitest-environment jsdom

import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { KPI_NO_VALUE } from "../../../shared/lib/format-utils";
import {
  FIXTURE_ACCOUNT,
  FIXTURE_FIRST_MEMBER,
  FIXTURE_JOINABLE_ORGANIZATION,
  FIXTURE_ORGANIZATION_MEMBERS,
  FIXTURE_ORGANIZATION_NAME,
  FIXTURE_SESSION_DISCOVERY,
  measuredAnalysisProgress,
  UNWIRED_GUIDED_ONBOARDING_DATA,
  type UnwiredOnboardingField,
} from "../../lib/guided-onboarding-fixtures";
import { ANALYZED_UNAVAILABLE_LABEL } from "../guided-onboarding-analysis-step";
import {
  OnboardingAnalysisEstimateStatus,
  OnboardingAnalysisProgressStatus,
  OnboardingProgressOperand,
  type OnboardingSessionDiscovery,
  UNKNOWN_ANALYSIS_PROGRESS,
  UNKNOWN_SESSION_DISCOVERY,
} from "../guided-onboarding-data";
import { GuidedOnboardingDialog } from "../guided-onboarding-dialog";
import type { GuidedOnboardingDialogProps } from "../guided-onboarding-types";

const DOWNLOAD_HREFS = {
  linux: "https://downloads.test/Closedloop.AppImage",
  mac: "https://downloads.test/Closedloop-universal.dmg",
  windows: "https://downloads.test/Closedloop-Setup.exe",
} as const;

const TICKET_SLUG = /^ISS-\d+$/;
const SESSIONS_FOUND = /sessions found/;
const ANALYSIS_COMPLETE_HEADING = "Session analysis complete.";
const ANALYSIS_STARTED_HEADING = "Session analysis started.";
const OVERSHOT_ROW_COUNTS = /940 found\s*·\s*2,443 analyzed/;
const EXISTING_MEMBER_CLAIM = /people at your company already use Closedloop/;
const SIZE_OR_DURATION = /\d+(\.\d+)?\s(B|KB|MB|GB)|\d+\sminutes?/;
const ANALYSIS_COMPLETE_CLAIM = /Session analysis complete\./;
const BYTE_SIZE_CLAIM = /\d+(\.\d+)?\s(B|KB|MB|GB)\sof logs/;
const DURATION_CLAIM = /estimated to take/;
const PERCENT_CAPTION = /^\d+%$/;
const ANALYZED_COUNT = /analyzed$/;
const ZERO_MINUTE_ESTIMATE = /estimated to take 0 minutes/;
const ONE_MINUTE_ESTIMATE = /estimated to take 1 minute\./;

const SESSIONS_ANALYZED_CLAIM = /have been analyzed/;
const SCAN_ACTIVITY_CLAIM = /We're analyzing/;
const UNNAMED_COMPANY_SENTENCE =
  /You're the first person from your company to join Closedloop\./;
const INFERRED_COMPANY_SENTENCE = new RegExp(
  `You're the first person from ${FIXTURE_ORGANIZATION_NAME} to join Closedloop\\.`
);
const EMAIL_DOMAIN_COPY = /email domain/i;

function measuredFixture(): Extract<
  OnboardingSessionDiscovery,
  { status: "measured" }
> {
  if (FIXTURE_SESSION_DISCOVERY.status !== "measured") {
    throw new Error("FIXTURE_SESSION_DISCOVERY is expected to be measured");
  }
  return FIXTURE_SESSION_DISCOVERY;
}

describe("guided onboarding measured-data honesty", () => {
  it("says the session count is unavailable rather than inventing one", () => {
    renderDialog({
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(40),
    });

    expect(
      screen
        .getByRole("progressbar", { name: "Overall import progress" })
        .getAttribute("aria-valuenow")
    ).toBe("40");

    expect(screen.getByText("Session count unavailable")).not.toBeNull();
    expect(screen.getByText("No session sources reported yet")).not.toBeNull();
    expect(screen.queryByText(SESSIONS_FOUND)).toBeNull();
    expect(
      screen.queryByRole("progressbar", { name: "Claude Code import progress" })
    ).toBeNull();
  });

  it("states the counts once a scan reports them", () => {
    renderDialog({
      discovery: FIXTURE_SESSION_DISCOVERY,
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(40),
    });

    expect(screen.getByText("270 sessions found")).not.toBeNull();
    expect(screen.queryByText("Session count unavailable")).toBeNull();
    expect(
      screen.getByRole("progressbar", { name: "Claude Code import progress" })
    ).not.toBeNull();
  });

  it("derives per-source progress from the analyzed and found counts", () => {
    renderDialog({
      discovery: FIXTURE_SESSION_DISCOVERY,
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(40),
    });

    expect(
      screen
        .getByRole("progressbar", { name: "Claude Code import progress" })
        .getAttribute("aria-valuenow")
    ).toBe("100");
    expect(
      screen
        .getByRole("progressbar", { name: "Codex import progress" })
        .getAttribute("aria-valuenow")
    ).toBe("50");
  });

  it("omits size and duration from the copy until they are measured", () => {
    const { unmount } = renderDialog({
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(40),
    });
    expect(screen.queryByText(SIZE_OR_DURATION)).toBeNull();
    unmount();

    renderDialog({
      discovery: FIXTURE_SESSION_DISCOVERY,
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(40),
    });
    expect(screen.getByText(SIZE_OR_DURATION)).not.toBeNull();
  });

  it("makes no completion claim about sessions the scan never reported", () => {
    const { unmount } = renderDialog({
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(100),
    });

    expect(
      screen
        .getByRole("progressbar", { name: "Overall import progress" })
        .getAttribute("aria-valuenow")
    ).toBe("100");

    expect(screen.queryByText(ANALYSIS_COMPLETE_CLAIM)).toBeNull();
    expect(screen.queryByText(SESSIONS_ANALYZED_CLAIM)).toBeNull();
    expect(screen.getByText("Session count unavailable")).not.toBeNull();
    unmount();

    renderDialog({
      discovery: FIXTURE_SESSION_DISCOVERY,
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(100),
    });
    expect(screen.getByText(ANALYSIS_COMPLETE_CLAIM)).not.toBeNull();
    expect(screen.getByText(SESSIONS_ANALYZED_CLAIM)).not.toBeNull();
  });

  it("claims no scan is running until the scan reports", () => {
    renderDialog({
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(40),
    });
    expect(screen.queryByText(SCAN_ACTIVITY_CLAIM)).toBeNull();
    expect(screen.getByText("No session sources reported yet")).not.toBeNull();
  });

  it("claims no teammates while the membership lookup is unknown", () => {
    renderDialog({ phase: OnboardingPhase.InviteTeam });

    expect(screen.getByRole("button", { name: "Skip for now" })).not.toBeNull();

    expect(screen.queryByText(EXISTING_MEMBER_CLAIM)).toBeNull();
    expect(screen.queryByText("Sample User")).toBeNull();
  });

  it("names teammates only from a completed membership lookup", () => {
    renderDialog({
      members: FIXTURE_ORGANIZATION_MEMBERS,
      phase: OnboardingPhase.InviteTeam,
    });

    expect(screen.getByText("Sample User")).not.toBeNull();
    expect(screen.getByText(EXISTING_MEMBER_CLAIM)).not.toBeNull();
  });

  it("makes no count claim for an organization known to be empty", () => {
    renderDialog({
      members: FIXTURE_FIRST_MEMBER,
      phase: OnboardingPhase.InviteTeam,
    });

    expect(screen.queryByText(EXISTING_MEMBER_CLAIM)).toBeNull();
    expect(screen.queryByText("Sample User")).toBeNull();
    expect(screen.getByRole("button", { name: "Skip for now" })).not.toBeNull();
  });

  it("shows no address when the signed-in identity is unknown", () => {
    renderDialog({ phase: OnboardingPhase.ChooseOrganization });

    const signedIn = screen.getByText("Signed in");
    expect(signedIn.textContent).not.toContain("@");
  });

  it("shows the address the host supplied", () => {
    renderDialog({
      account: FIXTURE_ACCOUNT,
      phase: OnboardingPhase.ChooseOrganization,
    });

    expect(
      screen.getByText("Signed in as signed-in-user@example.com")
    ).not.toBeNull();
  });

  it("offers no Join affordance until an organization is actually matched", () => {
    renderDialog({ phase: OnboardingPhase.ChooseOrganization });

    expect(
      screen.getByRole("dialog", { name: "Choose an organization" })
    ).not.toBeNull();

    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
    expect(
      screen.getByText("Checking for organizations you can join")
    ).not.toBeNull();
  });

  it("says so when no authorized organization is ready to join", () => {
    renderDialog({
      joinableOrganization: { status: "none" },
      phase: OnboardingPhase.ChooseOrganization,
    });

    expect(
      screen.getByText("No authorized organization is ready to join")
    ).not.toBeNull();
    expect(screen.queryByText(EMAIL_DOMAIN_COPY)).toBeNull();
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
  });

  it("names the authorized organization the host supplied", () => {
    renderDialog({
      joinableOrganization: FIXTURE_JOINABLE_ORGANIZATION,
      onJoinOrganization: vi.fn(),
      phase: OnboardingPhase.ChooseOrganization,
    });

    expect(screen.getByText("Example Organization")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Join" })).not.toBeNull();
  });

  it("offers no Join where the host cannot honor one", () => {
    renderDialog({
      joinableOrganization: FIXTURE_JOINABLE_ORGANIZATION,
      phase: OnboardingPhase.ChooseOrganization,
    });

    expect(screen.getByText("Example Organization")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
  });

  it("says 'your company' when no company was inferred", () => {
    renderDialog({
      organizationName: "",
      phase: OnboardingPhase.CreateOrganization,
    });

    expect(screen.getByText(UNNAMED_COMPANY_SENTENCE)).not.toBeNull();
  });

  it("names the company the host inferred", () => {
    renderDialog({
      organizationName: FIXTURE_ORGANIZATION_NAME,
      phase: OnboardingPhase.CreateOrganization,
    });

    expect(screen.getByText(INFERRED_COMPANY_SENTENCE)).not.toBeNull();
  });
});

describe("guided onboarding analysis step, partial measurements", () => {
  it("states no duration while the estimate is still calculating", () => {
    const { unmount } = renderDialog({
      discovery: {
        ...measuredFixture(),
        estimate: { status: OnboardingAnalysisEstimateStatus.Calculating },
      },
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(31),
    });

    expect(screen.getByText(BYTE_SIZE_CLAIM)).not.toBeNull();
    expect(screen.queryByText(DURATION_CLAIM)).toBeNull();
    unmount();

    renderDialog({
      discovery: FIXTURE_SESSION_DISCOVERY,
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(31),
    });
    expect(screen.getByText(DURATION_CLAIM)).not.toBeNull();
  });

  it("shows no percentage at all when progress is unreported", () => {
    const { unmount } = renderDialog({
      discovery: FIXTURE_SESSION_DISCOVERY,
      phase: OnboardingPhase.SessionDiscovery,
      progress: UNKNOWN_ANALYSIS_PROGRESS,
    });

    expect(screen.queryByText(PERCENT_CAPTION)).toBeNull();
    expect(
      screen
        .getByRole("progressbar", { name: "Overall import progress" })
        .getAttribute("aria-valuenow")
    ).toBeNull();
    unmount();

    renderDialog({
      discovery: FIXTURE_SESSION_DISCOVERY,
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(31),
    });
    expect(screen.getByText(PERCENT_CAPTION)).not.toBeNull();
  });

  it("still gates Continue while nothing at all has been reported", () => {
    renderDialog({
      discovery: UNKNOWN_SESSION_DISCOVERY,
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(0),
    });

    expect(
      screen.getByRole("button", { name: "Continue" }).hasAttribute("disabled")
    ).toBe(true);
  });

  it("enables Continue on a measured inventory with nothing analyzed yet", () => {
    renderDialog({
      discovery: { ...measuredFixture(), sessionsAnalyzed: 0 },
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(0),
    });

    expect(
      screen.getByRole("button", { name: "Continue" }).hasAttribute("disabled")
    ).toBe(false);
  });

  it("obeys a host that has already answered the question itself", () => {
    const { unmount } = renderDialog({
      analysisStarted: false,
      discovery: measuredFixture(),
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(40),
    });
    expect(
      screen.getByRole("button", { name: "Continue" }).hasAttribute("disabled")
    ).toBe(true);
    unmount();

    renderDialog({
      analysisStarted: true,
      discovery: UNKNOWN_SESSION_DISCOVERY,
      phase: OnboardingPhase.SessionDiscovery,
      progress: UNKNOWN_ANALYSIS_PROGRESS,
    });
    expect(
      screen.getByRole("button", { name: "Continue" }).hasAttribute("disabled")
    ).toBe(false);
  });

  it("never blocks Continue on a byte lane that has not landed its first bytes (ISS-10624)", () => {
    renderDialog({
      discovery: { ...measuredFixture(), sessionsAnalyzed: null },
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(0),
    });

    expect(
      screen.getByRole("button", { name: "Continue" }).hasAttribute("disabled")
    ).toBe(false);
  });

  it("lets the visitor continue while progress is still unknown", () => {
    renderDialog({
      discovery: FIXTURE_SESSION_DISCOVERY,
      phase: OnboardingPhase.SessionDiscovery,
      progress: UNKNOWN_ANALYSIS_PROGRESS,
    });

    expect(
      screen.getByRole("button", { name: "Continue" }).hasAttribute("disabled")
    ).toBe(false);
  });

  it("never states a zero-minute estimate for a sub-minute one", () => {
    renderDialog({
      discovery: {
        estimate: {
          remainingMinutes: 0.3,
          status: OnboardingAnalysisEstimateStatus.Measured,
        },
        logBytes: 4096,
        sessionsAnalyzed: null,
        sessionsFound: 12,
        sources: [],
        status: "measured",
      },
      phase: OnboardingPhase.SessionDiscovery,
      progress: UNKNOWN_ANALYSIS_PROGRESS,
    });

    expect(screen.queryByText(ZERO_MINUTE_ESTIMATE)).toBeNull();
    expect(screen.getByText(ONE_MINUTE_ESTIMATE)).not.toBeNull();
  });

  it("names a found count without an analyzed one until the store is read", () => {
    renderDialog({
      discovery: {
        estimate: { status: OnboardingAnalysisEstimateStatus.Calculating },
        logBytes: null,
        sessionsAnalyzed: null,
        sessionsFound: 12,
        sources: [
          {
            detection: { analyzed: null, found: 12, status: "detected" },
            harness: "claude",
            label: "Claude Code",
          },
        ],
        status: "measured",
      },
      phase: OnboardingPhase.SessionDiscovery,
      progress: UNKNOWN_ANALYSIS_PROGRESS,
    });

    expect(screen.getByText("12 found")).not.toBeNull();
    expect(screen.queryByText(ANALYZED_COUNT)).toBeNull();
  });
  it("renders an empty resting track, never an animated one, for a source that is not on the machine", () => {
    renderDialog({
      discovery: FIXTURE_SESSION_DISCOVERY,
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(40),
    });

    expect(screen.getByText("Not detected")).not.toBeNull();
    const bars = screen.getAllByRole("progressbar");
    expect(bars.length).toBe(4);
    for (const bar of bars) {
      expect(bar.getAttribute("data-state")).not.toBe("indeterminate");
    }
  });

  it("names the missing operand and stops sweeping when no lane can state a percentage (ISS-10624)", () => {
    renderDialog({
      discovery: {
        estimate: { status: OnboardingAnalysisEstimateStatus.Calculating },
        logBytes: 8192,
        sessionsAnalyzed: null,
        sessionsFound: 1092,
        sources: [
          {
            detection: {
              analyzed: null,
              analyzedWithheld: true,
              found: 946,
              status: "detected",
            },
            harness: "claude",
            label: "Claude Code",
          },
        ],
        status: "measured",
      },
      phase: OnboardingPhase.SessionDiscovery,
      progress: {
        missing: OnboardingProgressOperand.AnalyzedSessions,
        status: OnboardingAnalysisProgressStatus.Unavailable,
      },
    });

    expect(screen.queryByText(KPI_NO_VALUE)).toBeNull();
    expect(
      screen.getAllByText(ANALYZED_UNAVAILABLE_LABEL).length
    ).toBeGreaterThan(0);

    const overall = screen.getByRole("progressbar", {
      name: "Overall import progress",
    });
    expect(overall.getAttribute("data-state")).toBe("indeterminate");
    expect(overall.querySelector("[data-slot='progress-sheen']")).toBeNull();
    const source = screen.getByRole("progressbar", {
      name: "Claude Code import progress",
    });
    expect(source.querySelector("[data-slot='progress-sheen']")).toBeNull();
  });

  it("keeps sweeping a detected source whose analyzed count is merely unread", () => {
    renderDialog({
      discovery: {
        estimate: { status: OnboardingAnalysisEstimateStatus.Calculating },
        logBytes: 8192,
        sessionsAnalyzed: null,
        sessionsFound: 946,
        sources: [
          {
            detection: { analyzed: null, found: 946, status: "detected" },
            harness: "claude",
            label: "Claude Code",
          },
        ],
        status: "measured",
      },
      phase: OnboardingPhase.SessionDiscovery,
      progress: UNKNOWN_ANALYSIS_PROGRESS,
    });

    const source = screen.getByRole("progressbar", {
      name: "Claude Code import progress",
    });
    expect(source.querySelector("[data-slot='progress-sheen']")).not.toBeNull();
    expect(screen.queryByText(ANALYZED_UNAVAILABLE_LABEL)).toBeNull();
  });

  it("holds the bar of a source whose store outlived its transcripts, while still stating its count", () => {
    renderDialog({
      discovery: {
        estimate: { status: OnboardingAnalysisEstimateStatus.Complete },
        logBytes: 8192,
        sessionsAnalyzed: 2443,
        sessionsFound: 940,
        sources: [
          {
            detection: {
              analyzed: 2443,
              analyzedWithheld: true,
              found: 940,
              status: "detected",
            },
            harness: "claude",
            label: "Claude Code",
          },
        ],
        status: "measured",
      },
      phase: OnboardingPhase.SessionDiscovery,
      progress: {
        missing: OnboardingProgressOperand.AnalyzedSessions,
        status: OnboardingAnalysisProgressStatus.Unavailable,
      },
    });

    const source = screen.getByRole("progressbar", {
      name: "Claude Code import progress",
    });
    expect(source.querySelector("[data-slot='progress-sheen']")).toBeNull();
    expect(screen.getByText(OVERSHOT_ROW_COUNTS)).not.toBeNull();
    expect(
      screen.getAllByText(ANALYZED_UNAVAILABLE_LABEL).length
    ).toBeGreaterThan(0);
    expect(screen.queryByText(ANALYSIS_COMPLETE_HEADING)).toBeNull();
    expect(screen.getByText(ANALYSIS_STARTED_HEADING)).not.toBeNull();
  });

  it("keeps the live bar of a sibling whose own ratio divides while one source is held", () => {
    renderDialog({
      discovery: {
        estimate: { status: OnboardingAnalysisEstimateStatus.Complete },
        logBytes: 8192,
        sessionsAnalyzed: 2447,
        sessionsFound: 1086,
        sources: [
          {
            detection: {
              analyzed: 2443,
              analyzedWithheld: true,
              found: 940,
              status: "detected",
            },
            harness: "claude",
            label: "Claude Code",
          },
          {
            detection: { analyzed: 4, found: 146, status: "detected" },
            harness: "codex",
            label: "Codex",
          },
        ],
        status: "measured",
      },
      phase: OnboardingPhase.SessionDiscovery,
      progress: {
        missing: OnboardingProgressOperand.AnalyzedSessions,
        status: OnboardingAnalysisProgressStatus.Unavailable,
      },
    });

    const held = screen.getByRole("progressbar", {
      name: "Claude Code import progress",
    });
    const live = screen.getByRole("progressbar", {
      name: "Codex import progress",
    });
    expect(held.querySelector("[data-slot='progress-sheen']")).toBeNull();
    expect(live.querySelector("[data-slot='progress-sheen']")).not.toBeNull();
    expect(live.getAttribute("aria-valuenow")).toBe("3");
  });

  it("renders the real percentage the parse lane supports, rather than withholding it", () => {
    renderDialog({
      discovery: {
        estimate: { status: OnboardingAnalysisEstimateStatus.Calculating },
        logBytes: 8192,
        sessionsAnalyzed: null,
        sessionsFound: 1092,
        sources: [],
        status: "measured",
      },
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(36),
    });

    const overall = screen.getByRole("progressbar", {
      name: "Overall import progress",
    });
    expect(overall.getAttribute("aria-valuenow")).toBe("36");
    expect(screen.getByText("36%")).not.toBeNull();
    expect(screen.queryByText(KPI_NO_VALUE)).toBeNull();
    expect(screen.queryByText(ANALYZED_UNAVAILABLE_LABEL)).toBeNull();
  });

  it("does not round 3,985 of 4,004 into a completed source", () => {
    renderDialog({
      discovery: {
        ...measuredFixture(),
        sources: [
          {
            detection: { analyzed: 3985, found: 4004, status: "detected" },
            harness: "claude",
            label: "Claude Code",
          },
        ],
      },
      phase: OnboardingPhase.SessionDiscovery,
      progress: measuredAnalysisProgress(99),
    });

    const bar = screen.getByRole("progressbar", {
      name: "Claude Code import progress",
    });
    expect(bar.getAttribute("aria-valuenow")).toBe("99");
    expect(bar.getAttribute("data-state")).not.toBe("complete");
  });
});

describe("unwired-data register", () => {
  it("attributes every unwired value to a ticket and a surface", () => {
    const entries = Object.entries(UNWIRED_GUIDED_ONBOARDING_DATA);
    expect(entries.length).toBeGreaterThan(0);

    for (const [field, datum] of entries) {
      expect(datum.ownedBy, `${field} owner`).toMatch(TICKET_SLUG);
      expect(datum.surface.length, `${field} surface`).toBeGreaterThan(0);
      expect(datum.presentsAs.length, `${field} description`).toBeGreaterThan(
        0
      );
    }
  });

  it("registers a fixture value for every field it names", () => {
    for (const field of Object.keys(
      UNWIRED_GUIDED_ONBOARDING_DATA
    ) as UnwiredOnboardingField[]) {
      expect(resolveFixtureValue(field), field).toBeDefined();
    }
  });
});

function resolveFixtureValue(field: UnwiredOnboardingField): unknown {
  const values: Record<UnwiredOnboardingField, unknown> = {
    "joinableOrganization.name":
      FIXTURE_JOINABLE_ORGANIZATION.status === "available"
        ? FIXTURE_JOINABLE_ORGANIZATION.name
        : undefined,
    organizationName: FIXTURE_ORGANIZATION_NAME,
  };
  return values[field];
}

function renderDialog(props: Partial<GuidedOnboardingDialogProps>) {
  return render(
    <GuidedOnboardingDialog
      brand={<span>Closedloop.ai</span>}
      downloadHrefs={DOWNLOAD_HREFS}
      onComplete={vi.fn()}
      open
      {...props}
    />
  );
}

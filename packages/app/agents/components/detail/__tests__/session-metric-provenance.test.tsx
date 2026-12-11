import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { SUBSCRIPTION_BILLING_MODES } from "@repo/api/src/types/billing-mode";
import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  joinPropertySentences,
  metricProvenanceNote,
  resolveMetricProvenanceNote,
  SessionProvenanceMetric,
} from "../session-metric-provenance";
import {
  renderCanonicalSessionDetails,
  sessionDetailsValue,
} from "./session-details-test-helpers";

const SOURCE_CLAIM_RE = /not the transcript/;
const CLAIMS_AN_END_RE = /\bend\b/i;
const NONEXISTENCE_CLAIM_RE = /no (archived )?transcript exists/i;
const ABSENCE_WORDING_RE = /unavailable|never archived|does not exist/i;
const A_SUBSCRIPTION_MODE = [...SUBSCRIPTION_BILLING_MODES][0];

describe("ISS-7427 AC4 the fold decides which sessions may carry a note", () => {
  it("labels each of the three metrics when the main archive is terminally absent", () => {
    for (const metric of Object.values(SessionProvenanceMetric)) {
      expect(noteFor({ metric })).not.toBeNull();
    }
  });

  it("gives each metric its own sentence rather than one shared hedge", () => {
    const notes = Object.values(SessionProvenanceMetric).map((metric) =>
      noteFor({ metric })
    );
    expect(new Set(notes).size).toBe(notes.length);
  });

  it("claims only where the number came from, never that no transcript exists", () => {
    for (const metric of Object.values(SessionProvenanceMetric)) {
      const note = noteFor({ metric }) ?? "";
      expect(note).toMatch(SOURCE_CLAIM_RE);
      expect(note).not.toMatch(NONEXISTENCE_CLAIM_RE);
      expect(note).not.toMatch(ABSENCE_WORDING_RE);
    }
  });

  it.each([
    SessionEvidenceCoverage.MainReadable,
    SessionEvidenceCoverage.Pending,
    SessionEvidenceCoverage.NoEvidence,
    SessionEvidenceCoverage.NotApplicable,
  ])("says nothing on %s", (evidenceCoverage) => {
    for (const metric of Object.values(SessionProvenanceMetric)) {
      expect(noteFor({ evidenceCoverage, metric })).toBeNull();
    }
  });

  it("says nothing when the server does not classify at all", () => {
    for (const metric of Object.values(SessionProvenanceMetric)) {
      expect(
        resolveMetricProvenanceNote({
          disclosureEnabled: true,
          evidenceCoverage: undefined,
          metric,
          valueIsSourceBacked: true,
        })
      ).toBeNull();
    }
  });

  it("says nothing about a value the row is not rendering", () => {
    for (const metric of Object.values(SessionProvenanceMetric)) {
      expect(noteFor({ metric, valueIsSourceBacked: false })).toBeNull();
    }
  });

  it("returns a lone sentence verbatim so an unchanged row stays byte-identical", () => {
    expect(joinPropertySentences("Only this one")).toBe("Only this one");
    expect(joinPropertySentences(null, undefined)).toBeUndefined();
    expect(joinPropertySentences("First", "Second")).toBe("First. Second");
  });
});

describe("ISS-7427 provenance on canonical Session Details", () => {
  it.each([
    ["Estimated cost", SessionProvenanceMetric.Cost],
    ["Input tokens", SessionProvenanceMetric.Tokens],
    ["Output tokens", SessionProvenanceMetric.Tokens],
    ["Cache read tokens", SessionProvenanceMetric.Tokens],
    ["Cache write tokens", SessionProvenanceMetric.Tokens],
    ["Duration", SessionProvenanceMetric.Duration],
  ] as const)(
    "shows %s with its own visible source sentence exactly once",
    (label, metric) => {
      renderMetadataSession();
      const value = sessionDetailsValue(label);
      const note = metricProvenanceNote(metric);
      const sentence = within(value).getByText(note, { exact: true });
      expect(sentence).toBeVisible();
      expect(sentence).not.toHaveClass("sr-only");
      expect(value.textContent?.split(note)).toHaveLength(2);
    }
  );

  it("keeps the figures and all four counters unchanged when provenance appears", () => {
    const plain = renderMetadataSession({
      evidenceCoverage: SessionEvidenceCoverage.MainReadable,
    });
    const labels = [
      "Estimated cost",
      "Input tokens",
      "Output tokens",
      "Cache read tokens",
      "Cache write tokens",
      "Duration",
    ];
    const figures = labels.map(figure);
    plain.unmount();
    renderMetadataSession();
    expect(labels.map(figure)).toEqual(figures);
    expect(figure("Estimated cost")).toBe("$4.82");
    expect(figure("Input tokens")).not.toBe("");
  });

  it.each([
    SessionEvidenceCoverage.MainReadable,
    SessionEvidenceCoverage.Pending,
    SessionEvidenceCoverage.NoEvidence,
    SessionEvidenceCoverage.NotApplicable,
    undefined,
  ])("does not attach metadata-only provenance for %s", (evidenceCoverage) => {
    renderMetadataSession({ evidenceCoverage });
    for (const metric of Object.values(SessionProvenanceMetric)) {
      expect(screen.queryByText(metricProvenanceNote(metric))).toBeNull();
    }
    expect(figure("Estimated cost")).toBe("$4.82");
  });

  it("does not claim a recorded end on a running duration", () => {
    renderMetadataSession({
      status: SESSION_STATUS.ACTIVE,
      endedAt: null,
      lastActivityAt: new Date(),
    });
    expect(figure("Duration")).not.toBe("—");
    const note = within(sessionDetailsValue("Duration")).getByText(
      metricProvenanceNote(SessionProvenanceMetric.Duration)
    );
    expect(note).toBeVisible();
    expect(note.textContent).not.toMatch(CLAIMS_AN_END_RE);
  });

  it("does not call an unrecorded subscription zero synced usage", () => {
    renderMetadataSession({
      billingMode: A_SUBSCRIPTION_MODE,
      estimatedCost: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      tokensIn: 0,
      tokensOut: 0,
      cache: 0,
      cacheWrite: 0,
      turns: 1,
    });
    expect(figure("Estimated cost")).toBe("$0.00");
    expect(
      screen.queryByText(metricProvenanceNote(SessionProvenanceMetric.Cost))
    ).toBeNull();
    // ISS-13169: the unrecorded counter draws its dash, never a synced zero.
    expect(
      sessionDetailsValue("Input tokens").querySelector(
        '[data-slot="grid-empty-value"]'
      )
    ).not.toBeNull();
  });

  it("does not attach cost or token provenance when neither has a figure", () => {
    renderMetadataSession({
      estimatedCost: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      tokensIn: 0,
      tokensOut: 0,
      cache: 0,
      cacheWrite: 0,
      toolUseCount: 0,
      turns: 0,
    });
    // ISS-13169: the Cost row agrees with the unrecorded token rows' dash.
    expect(figure("Estimated cost")).toBe("—");
    expect(
      screen.queryByText(metricProvenanceNote(SessionProvenanceMetric.Cost))
    ).toBeNull();
    expect(
      screen.queryByText(metricProvenanceNote(SessionProvenanceMetric.Tokens))
    ).toBeNull();
    expect(
      within(sessionDetailsValue("Duration")).getByText(
        metricProvenanceNote(SessionProvenanceMetric.Duration)
      )
    ).toBeVisible();
  });
});

function renderMetadataSession(overrides: Partial<AgentSessionDetail> = {}) {
  return renderCanonicalSessionDetails(
    createAgentSessionDetailFixture({
      evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
      ...overrides,
    })
  );
}

function figure(label: string): string {
  const clone = sessionDetailsValue(label).cloneNode(true) as HTMLElement;
  for (const element of clone.querySelectorAll(".text-xs")) {
    element.remove();
  }
  return (clone.textContent ?? "").trim();
}
function noteFor({
  disclosureEnabled = true,
  evidenceCoverage = SessionEvidenceCoverage.MetadataOnly,
  metric,
  valueIsSourceBacked = true,
}: {
  disclosureEnabled?: boolean;
  evidenceCoverage?: AgentSessionDetail["evidenceCoverage"];
  metric: SessionProvenanceMetric;
  valueIsSourceBacked?: boolean;
}): string | null {
  return resolveMetricProvenanceNote({
    disclosureEnabled,
    evidenceCoverage,
    metric,
    valueIsSourceBacked,
  });
}

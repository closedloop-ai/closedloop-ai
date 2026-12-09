import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";
import { DISPLAYED_SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { TRACE_PREFIX_COUNTED_NOTE } from "@repo/app/shared/lib/trace-truncation-copy";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { LAUNCH_THREAD_SOURCE_UNKNOWN_EXPLANATION } from "../session-launch-attribution-view";
import {
  metricProvenanceNote,
  SessionProvenanceMetric,
} from "../session-metric-provenance";
import { SESSION_TURNS_POPULATION_NOTE } from "../session-population-notes";
import { SessionShellDetails } from "../session-shell-details";

describe("Session Details preserves live Properties facts (ISS-10799)", () => {
  it("shows the first skill's attribution position and source, not a launch claim", () => {
    mount({
      metadata: {
        harnessLaunchAttribution: {
          firstAttributedSkill: "cl-produce",
          observedSkillCount: 3,
          firstAttributedRecordIndex: 251,
          observedRecordCount: 381,
          promptSource: "sdk",
        },
      },
    });
    expect(row("first-skill")).toHaveTextContent("cl-produce");
    expect(row("first-skill")).toHaveTextContent("record 251 of 381");
    expect(row("first-skill")).toHaveTextContent("1 of 3 skills");
    expect(row("prompt-source")).toHaveTextContent("SDK");
  });

  it("keeps unknown thread provenance and the role and depth", () => {
    mount({
      metadata: {
        harnessLaunchAttribution: {
          threadSource: "future-source",
          depth: 2,
          agentRole: "reviewer",
          agentNickname: "Mira",
        },
      },
    });
    expect(row("thread")).toHaveTextContent("depth 2");
    expect(row("thread")).toHaveTextContent(
      LAUNCH_THREAD_SOURCE_UNKNOWN_EXPLANATION
    );
    expect(row("agent-role")).toHaveTextContent("reviewer (Mira)");
  });

  it("keeps count-specific prefix notes without claiming fallback rows are recorded parent turns", () => {
    mount({
      turns: null,
      eventsTruncated: true,
      steeringEpisodes: 2,
      steeringEpisodesTruncated: true,
    });
    expect(row("turn-count")).toHaveTextContent(
      `Turns were ${TRACE_PREFIX_COUNTED_NOTE}`
    );
    expect(row("steer-count")).toHaveTextContent(
      `Steering episodes were ${TRACE_PREFIX_COUNTED_NOTE}`
    );
    expect(row("turn-count")).not.toHaveTextContent(
      SESSION_TURNS_POPULATION_NOTE
    );
  });

  it("shows recorded zero turns and steers and the recorded turn population", () => {
    mount({ turns: 0, eventsTruncated: true, steeringEpisodes: 0 });
    expect(row("turn-count")).toHaveTextContent("0");
    expect(row("turn-count")).toHaveTextContent(SESSION_TURNS_POPULATION_NOTE);
    expect(row("turn-count")).not.toHaveTextContent(TRACE_PREFIX_COUNTED_NOTE);
    expect(row("steer-count")).toHaveTextContent("0");
    expect(row("steer-count")).not.toHaveTextContent(TRACE_PREFIX_COUNTED_NOTE);
  });

  it("does not fabricate zero work or launch facts for an older source", () => {
    mount({
      turns: null,
      turnItems: undefined,
      steeringEpisodes: null,
      metadata: null,
    });
    // ISS-13169: the unknown work counts draw their dash (ISS-5581), not a 0.
    for (const id of ["turn-count", "steer-count"]) {
      const row = document.querySelector(`[data-details-field="${id}"]`);
      expect(
        row?.querySelector('[data-slot="grid-empty-value"]')
      ).not.toBeNull();
      expect(row?.textContent).not.toMatch(ANY_DIGIT);
    }
    for (const id of [
      "thread",
      "agent-role",
      "first-skill",
      "prompt-source",
      "cache-write-ttl",
    ]) {
      expect(document.querySelector(`[data-details-field="${id}"]`)).toBeNull();
    }
    expect(screen.getByText("Session details")).toBeVisible();
  });

  it.each([true, false])(
    "keeps each token figure and its provenance when population disclosure is %s",
    (disclosed) => {
      mount(
        {
          tokensIn: 1_234_567,
          tokensOut: 890_123,
          cache: 456_789,
          cacheWrite: 0,
          evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
        },
        disclosed
      );
      for (const [id, figure] of [
        ["input-tokens", "1,234,567"],
        ["output-tokens", "890,123"],
        ["cache-read-tokens", "456,789"],
        ["cache-write-tokens", "0"],
      ]) {
        const element = row(id);
        expect(element).toHaveTextContent(figure);
        expect(element).toHaveTextContent(
          metricProvenanceNote(SessionProvenanceMetric.Tokens)
        );
        expect(
          element.textContent?.includes(
            "Tokens counts all round-trips, including delegated work"
          )
        ).toBe(disclosed);
      }
    }
  );

  it.each([true, false])(
    "keeps the priced cost and its provenance when population disclosure is %s",
    (disclosed) => {
      mount(
        {
          estimatedCost: 6229.94,
          evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
        },
        disclosed
      );
      expect(row("cost")).toHaveTextContent("$6,229.94");
      expect(row("cost")).toHaveTextContent(
        metricProvenanceNote(SessionProvenanceMetric.Cost)
      );
      expect(
        row("cost").textContent?.includes(
          "Cost covers all round-trips, including delegated work"
        )
      ).toBe(disclosed);
    }
  );
});

function mount(
  overrides: Parameters<typeof createAgentSessionDetailFixture>[0],
  disclosed = true
) {
  const session = createAgentSessionDetailFixture(overrides);
  return render(
    <AppCoreStoryProviders
      enabledFlags={
        disclosed ? [SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY] : []
      }
    >
      <SessionShellDetails
        displayedStatus={DISPLAYED_SESSION_STATUS.INACTIVE}
        session={session}
      />
    </AppCoreStoryProviders>
  );
}

function row(id: string) {
  const element = document.querySelector(`[data-details-field="${id}"]`);
  if (!element) {
    throw new Error(`Missing Details row ${id}`);
  }
  return element;
}

const ANY_DIGIT = /\d/;

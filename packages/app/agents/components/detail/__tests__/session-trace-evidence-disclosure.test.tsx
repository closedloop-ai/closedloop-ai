import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";
import { SESSION_TRACE_EVIDENCE_DISCLOSURE_FLAG_KEY } from "@repo/api/src/types/session-trace-evidence-disclosure-flag";
import { TRACE_EVENTS_TRUNCATED_NOTE } from "@repo/app/shared/lib/trace-truncation-copy";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import {
  getTraceCountLabel,
  TRACE_COUNT_METADATA_ONLY_NOTE,
} from "../session-trace-header";
import { withProviders } from "./agent-session-detail-view.test-helpers";

const TRACE_COUNT_SELECTOR = ".sd3-tracehead .sd3-th-count";

function labelFor(
  coverage: SessionEvidenceCoverage | undefined,
  options?: { discloseEvidence?: boolean; eventsTruncated?: boolean }
): string {
  return getTraceCountLabel(
    createAgentSessionDetailFixture({
      ...(coverage === undefined ? {} : { evidenceCoverage: coverage }),
      ...(options?.eventsTruncated === true ? { eventsTruncated: true } : {}),
    }),
    { discloseEvidence: options?.discloseEvidence }
  );
}

describe("session trace evidence disclosure (ISS-7427)", () => {
  it("discloses which population it counted when the main transcript is terminally absent", () => {
    expect(
      labelFor(SessionEvidenceCoverage.MetadataOnly, { discloseEvidence: true })
    ).toContain(TRACE_COUNT_METADATA_ONLY_NOTE);
  });

  it("stays byte-identical to the un-disclosed caption while the flag is off", () => {
    const session = createAgentSessionDetailFixture({
      evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
    });
    expect(getTraceCountLabel(session, { discloseEvidence: false })).toBe(
      getTraceCountLabel(session)
    );
    expect(
      getTraceCountLabel(session, { discloseEvidence: false })
    ).not.toContain(TRACE_COUNT_METADATA_ONLY_NOTE);
  });

  it("leaves a true zero on a readable transcript unqualified", () => {
    const label = getTraceCountLabel(
      createAgentSessionDetailFixture({
        evidenceCoverage: SessionEvidenceCoverage.MainReadable,
        turnItems: [],
        events: [],
      }),
      { discloseEvidence: true }
    );

    expect(label).toBe("0 events · 0 turns · 0 tool calls");
    expect(label).not.toContain(TRACE_COUNT_METADATA_ONLY_NOTE);
  });

  it("says nothing while the transcript is still pending", () => {
    expect(
      labelFor(SessionEvidenceCoverage.Pending, { discloseEvidence: true })
    ).not.toContain(TRACE_COUNT_METADATA_ONLY_NOTE);
  });

  it("says nothing when no evidence survives at all", () => {
    expect(
      labelFor(SessionEvidenceCoverage.NoEvidence, { discloseEvidence: true })
    ).not.toContain(TRACE_COUNT_METADATA_ONLY_NOTE);
  });

  it("says nothing when the server sent no classification", () => {
    expect(labelFor(undefined, { discloseEvidence: true })).not.toContain(
      TRACE_COUNT_METADATA_ONLY_NOTE
    );
  });

  it("composes with the truncation note instead of replacing it", () => {
    const session = createAgentSessionDetailFixture({
      evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
      eventsTruncated: true,
    });
    const rows = session.turnItems?.length ?? 0;

    expect(getTraceCountLabel(session, { discloseEvidence: true })).toBe(
      `${rows.toLocaleString()} events · 2 turns · 2 tool calls · ${TRACE_EVENTS_TRUNCATED_NOTE} · ${TRACE_COUNT_METADATA_ONLY_NOTE}`
    );
  });

  it("renders the disclosure in the trace heading on the composed view", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture({
            evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
          })}
        />,
        [SESSION_TRACE_EVIDENCE_DISCLOSURE_FLAG_KEY]
      )
    );

    expect(
      document.querySelector<HTMLElement>(TRACE_COUNT_SELECTOR)
    ).toHaveTextContent(TRACE_COUNT_METADATA_ONLY_NOTE);
  });

  it("renders no disclosure on the composed view while the flag is off", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture({
            evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
          })}
        />
      )
    );

    expect(
      document.querySelector<HTMLElement>(TRACE_COUNT_SELECTOR)
    ).not.toHaveTextContent(TRACE_COUNT_METADATA_ONLY_NOTE);
  });
});

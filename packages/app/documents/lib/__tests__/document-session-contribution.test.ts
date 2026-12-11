import {
  BranchTraceSessionHydrationState,
  BranchTraceUnavailableReason,
} from "@repo/api/src/types/branch-trace";
import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import { describe, expect, it } from "vitest";
import { distinctTimelineSessions } from "../../../shared/lib/sessions-timeline/timeline-session-cost";
import {
  PRD_830_CONTRIBUTING_SESSION_IDS,
  prd830SessionsResponse,
} from "../../../test/fixtures/document-sessions/prd-830-sessions";
import {
  DOCUMENT_SESSION_GROUP_COLORS,
  DocumentSessionFilter,
  DocumentSessionGroup,
  documentSessionGroupBy,
  documentSessionGroupCounts,
  documentSessionsForFilter,
} from "../document-session-contribution";

const CONTRIBUTING = PRD_830_CONTRIBUTING_SESSION_IDS;
const [CREATOR = ""] = CONTRIBUTING;

function response(): DocumentSessionsResponse {
  return structuredClone(prd830SessionsResponse);
}

function relatedIds(data: DocumentSessionsResponse): Set<string> {
  return new Set(
    distinctTimelineSessions(data.detail.sessions)
      .map((session) => session.sessionId)
      .filter((id) => !CONTRIBUTING.includes(id))
  );
}

describe("documentSessionGroupCounts (ISS-14403)", () => {
  it("puts every session in exactly one group", () => {
    const counts = documentSessionGroupCounts(response(), CONTRIBUTING);
    expect(counts[DocumentSessionFilter.All]).toBe(19);
    expect(counts[DocumentSessionFilter.Contributing]).toBe(3);
    expect(counts[DocumentSessionFilter.Related]).toBe(16);
  });

  it("counts a contributing id the response does not hold in no group", () => {
    const counts = documentSessionGroupCounts(response(), [
      ...CONTRIBUTING,
      "not-a-session",
    ]);
    expect(counts[DocumentSessionFilter.Contributing]).toBe(3);
    expect(counts[DocumentSessionFilter.All]).toBe(19);
  });

  it("reports an empty group as 0", () => {
    const counts = documentSessionGroupCounts(response(), []);
    expect(counts[DocumentSessionFilter.Contributing]).toBe(0);
    expect(counts[DocumentSessionFilter.Related]).toBe(19);
  });
});

describe("documentSessionsForFilter (ISS-14403)", () => {
  it("returns the response unchanged for All", () => {
    const data = response();
    expect(
      documentSessionsForFilter(data, CONTRIBUTING, DocumentSessionFilter.All)
    ).toBe(data);
  });

  it("narrows sessions, trace items, trace membership and count to Contributing", () => {
    const shown = documentSessionsForFilter(
      response(),
      CONTRIBUTING,
      DocumentSessionFilter.Contributing
    );
    const expected = new Set(CONTRIBUTING);
    expect(new Set(shown.detail.sessions.map((s) => s.sessionId))).toEqual(
      expected
    );
    for (const item of shown.trace.items) {
      expect(expected.has(item.sessionId)).toBe(true);
    }
    expect(
      new Set(shown.trace.sessions.map((s) => s.identity.artifactId))
    ).toEqual(expected);
    expect(shown.trace.qualifyingSessionCount).toBe(3);
  });

  it("narrows to Related as the complement of Contributing", () => {
    const data = response();
    const shown = documentSessionsForFilter(
      data,
      CONTRIBUTING,
      DocumentSessionFilter.Related
    );
    expect(new Set(shown.detail.sessions.map((s) => s.sessionId))).toEqual(
      relatedIds(data)
    );
    expect(shown.trace.qualifyingSessionCount).toBe(16);
  });

  it("splits the attributed total so both groups sum to the document total", () => {
    const data = response();
    const total = data.detail.attributedCostUsd ?? Number.NaN;
    const contributing = documentSessionsForFilter(
      data,
      CONTRIBUTING,
      DocumentSessionFilter.Contributing
    ).detail.attributedCostUsd;
    const related = documentSessionsForFilter(
      data,
      CONTRIBUTING,
      DocumentSessionFilter.Related
    ).detail.attributedCostUsd;
    expect((contributing ?? Number.NaN) + (related ?? Number.NaN)).toBeCloseTo(
      total
    );
  });

  it("keeps an unknown attributed total unknown", () => {
    const data = response();
    data.detail.attributedCostUsd = null;
    expect(
      documentSessionsForFilter(
        data,
        CONTRIBUTING,
        DocumentSessionFilter.Contributing
      ).detail.attributedCostUsd
    ).toBeNull();
  });
});

describe("documentSessionGroupBy (ISS-14403)", () => {
  it("colours each session's bars by its group", () => {
    const groupBy = documentSessionGroupBy([CREATOR]);
    const [related = ""] = relatedIds(response());
    expect(groupBy.groupFor(CREATOR)).toMatchObject({
      key: DocumentSessionGroup.Contributing,
      color: DOCUMENT_SESSION_GROUP_COLORS[DocumentSessionGroup.Contributing],
      sortRank: 0,
    });
    expect(groupBy.groupFor(related)).toMatchObject({
      key: DocumentSessionGroup.Related,
      color: DOCUMENT_SESSION_GROUP_COLORS[DocumentSessionGroup.Related],
      sortRank: 1,
    });
  });
});

function withOneUnavailablePerGroup(): {
  data: DocumentSessionsResponse;
  failed: Set<string>;
} {
  const data = response();
  const [related = ""] = relatedIds(data);
  const failed = new Set([CREATOR, related]);
  data.detail.sessions = data.detail.sessions.filter(
    (session) => !failed.has(session.sessionId)
  );
  data.trace.sessions = data.trace.sessions.map((session) =>
    failed.has(session.identity.artifactId)
      ? {
          identity: session.identity,
          state: BranchTraceSessionHydrationState.Unavailable,
          reason: BranchTraceUnavailableReason.Permission,
        }
      : session
  );
  return { data, failed };
}

describe("sessions that failed to load (ISS-14403 review)", () => {
  it("still counts them in their group", () => {
    const { data } = withOneUnavailablePerGroup();
    const counts = documentSessionGroupCounts(data, CONTRIBUTING);
    expect(counts[DocumentSessionFilter.All]).toBe(19);
    expect(counts[DocumentSessionFilter.Contributing]).toBe(3);
    expect(counts[DocumentSessionFilter.Related]).toBe(16);
  });

  it.each([
    [DocumentSessionFilter.Contributing, 3],
    [DocumentSessionFilter.Related, 16],
  ] as const)(
    "keeps %s's failed session qualifying, so it stays disclosed as not rendered",
    (filter, qualifying) => {
      const { data, failed } = withOneUnavailablePerGroup();
      const shown = documentSessionsForFilter(data, CONTRIBUTING, filter);
      expect(shown.trace.qualifyingSessionCount).toBe(qualifying);
      expect(shown.trace.qualifyingSessionCount).toBe(
        shown.trace.sessions.length
      );
      expect(
        shown.trace.sessions.filter(
          (session) =>
            failed.has(session.identity.artifactId) &&
            session.state === BranchTraceSessionHydrationState.Unavailable
        )
      ).toHaveLength(1);
      expect(shown.detail.sessions).toHaveLength(qualifying - 1);
    }
  );
});

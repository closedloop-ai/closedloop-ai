import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAgentSessionDbMock,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { listSessionsByArtifactIds } from "./list-by-artifact-ids";
import {
  agentSessionListSelect,
  agentSessionListSelectForOrganization,
} from "./records";
import { readSessionListOffsetPage } from "./session-list-compiled-read";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const ORG_ID = "019f0fcb-8336-7c4d-9f64-528fb9520c32";
const OTHER_ORG_ID = "019f0fcb-8336-7c4d-9f64-528fb9520c33";
const SESSION_ARTIFACT_ID = "019f0fcb-8336-7c4d-9f64-528fb9520c34";

type CapturedSelect = {
  artifact?: { select?: { tagArtifacts?: { where?: unknown } } };
};

function tagJoinPredicateOf(select: unknown): unknown {
  return (select as CapturedSelect).artifact?.select?.tagArtifacts?.where;
}

describe("Sessions reads scope the artifact-tag join in SQL (ISS-8712)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("puts the org predicate on the relation the paginated list page selects", async () => {
    const sessionDetail = await readListPage(ORG_ID);

    const [args] = sessionDetail.findMany.mock.calls[0] ?? [];
    expect(tagJoinPredicateOf(args?.select)).toEqual({
      tag: { organizationId: ORG_ID },
    });
  });

  it("puts it on the by-artifact-ids read too", async () => {
    const sessionDetail = buildAgentSessionDbMock();
    installDb({ sessionDetail });

    await listSessionsByArtifactIds(ORG_ID, [SESSION_ARTIFACT_ID]);

    const [args] = sessionDetail.findMany.mock.calls[0] ?? [];
    expect(tagJoinPredicateOf(args?.select)).toEqual({
      tag: { organizationId: ORG_ID },
    });
  });

  it("scopes to the CALLER's org, not a constant", async () => {
    const sessionDetail = await readListPage(OTHER_ORG_ID);

    const [args] = sessionDetail.findMany.mock.calls[0] ?? [];
    expect(tagJoinPredicateOf(args?.select)).toEqual({
      tag: { organizationId: OTHER_ORG_ID },
    });
  });

  it("leaves the unscoped select genuinely unscoped, so the two are distinguishable", () => {
    expect(tagJoinPredicateOf(agentSessionListSelect)).toBeUndefined();
    expect(
      tagJoinPredicateOf(agentSessionListSelectForOrganization(ORG_ID))
    ).toEqual({ tag: { organizationId: ORG_ID } });
  });
});

async function readListPage(organizationId: string) {
  const sessionDetail = buildAgentSessionDbMock();
  installDb({
    sessionDetail,
    $queryRaw: vi
      .fn()
      .mockResolvedValueOnce([{ id: SESSION_ARTIFACT_ID }])
      .mockResolvedValue([{ total: 1 }]),
  });
  await readSessionListOffsetPage(
    { organizationId, filters: { quality: "all" } },
    { offset: 0, limit: 10 }
  );
  return sessionDetail;
}

import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  type ComponentVersion,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { createHttpAgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import type { ApiTransportFetch } from "@repo/app/shared/api/api-adapter";
import { createApiClient } from "@repo/app/shared/api/create-api-client";
import { describe, expect, it } from "vitest";
import { createHarness } from "../../../../test/cloud-api-fetch-ipc-test-harness";
import type { DesktopApi } from "../../types/desktop-api";
import { createDesktopCloudApiAdapter } from "../cloud-api-adapter";

const SLUG = "skill::reviewer";
const WEB_ORIGIN = "https://api.web.test";

function detailPayload(versions: unknown[]): unknown {
  const detail: Omit<AgentComponentDetail, "versions"> = {
    id: "uuid-parity",
    slug: SLUG,
    name: "reviewer",
    kind: AgentComponentKind.Skill,
    sourceType: SourceType.Repo,
    source: "acme/repo",
    harness: Harness.Claude,
    invocations: 2,
    sessions: 1,
    locPerDollar: 3,
    trend: [1, 2],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-06-01T00:00:00.000Z",
    properties: { path: "/skills/reviewer/SKILL.md", format: "md" },
    prompt: "Current body.",
    resolvedState: ComponentResolvedState.Resolved,
    sessionsTab: [],
    sessionsTabTruncated: false,
    branchesTab: [],
    branchesTabTruncated: false,
    provenance: [],
    usageSessions: [],
    locDelta: null,
    successRate: null,
    successDelta: null,
    tokenEfficiencyDelta: null,
    efficiencyTrend: [],
    mergedPrs: null,
  };
  return { ...detail, versions };
}

const CURRENT_REVISION: ComponentVersion = {
  hash: "aaaaaaaa11111111",
  definitionHash: "f".repeat(64),
  normalizerContractVersion: 1,
  source: "acme/repo",
  format: "md",
  createdAt: "2026-06-01T00:00:00.000Z",
  isCurrent: true,
  content: "Current body.",
};

const AUTHORED_FORK: ComponentVersion = {
  hash: "bbbbbbbb22222222",
  source: "acme/repo",
  format: "md",
  createdAt: "2026-07-01T00:00:00.000Z",
  isCurrent: false,
  content: "Forked on web.",
  forkedFromHash: "aaaaaaaa11111111",
};

const LEGACY_REVISION = {
  hash: "cccccccc33333333",
  source: "acme/repo",
  format: "md",
  createdAt: "2026-05-01T00:00:00.000Z",
  isCurrent: false,
  content: "Older body.",
};

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify({ success: true, data: payload }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function webDetail(payload: unknown): Promise<AgentComponentDetail> {
  const doFetch: ApiTransportFetch = () =>
    Promise.resolve(jsonResponse(payload));
  const client = createApiClient({
    getToken: () => Promise.resolve("web-token"),
    userId: "user-1",
    orgId: "org-1",
    deploymentId: undefined,
    honorsAbortSignal: true,
    waitForAuthLoaded: () => Promise.resolve(),
    resolveApiOrigin: () => WEB_ORIGIN,
    doFetch,
  });
  return createHttpAgentComponentsDataSource(client).detail(SLUG);
}

function desktopDetail(payload: unknown): Promise<AgentComponentDetail> {
  const main = createHarness({}, jsonResponse(payload));
  const adapter = createDesktopCloudApiAdapter({
    cloudApiFetch: main.invoke,
  } as Pick<DesktopApi, "cloudApiFetch"> as DesktopApi);
  const client = createApiClient({
    getToken: () => Promise.resolve("desktop-sentinel"),
    userId: "user-1",
    orgId: "org-1",
    deploymentId: undefined,
    honorsAbortSignal: adapter.honorsAbortSignal ?? true,
    waitForAuthLoaded: () => Promise.resolve(),
    resolveApiOrigin: adapter.resolveApiOrigin,
    doFetch: adapter.fetch ?? globalThis.fetch,
  });
  return createHttpAgentComponentsDataSource(client).detail(SLUG);
}

describe("agent-component detail: desktop cloud bridge and web read parity", () => {
  it("hands both shells the same revisions, including an authored fork", async () => {
    const payload = detailPayload([AUTHORED_FORK, CURRENT_REVISION]);

    const [web, desktop] = await Promise.all([
      webDetail(payload),
      desktopDetail(payload),
    ]);

    expect(desktop).toEqual(web);
    expect(desktop.versions).toEqual([AUTHORED_FORK, CURRENT_REVISION]);
  });

  it("round-trips a revision that omits the optional fields byte-for-byte on both shells", async () => {
    const payload = detailPayload([CURRENT_REVISION, LEGACY_REVISION]);

    const [web, desktop] = await Promise.all([
      webDetail(payload),
      desktopDetail(payload),
    ]);

    expect(desktop).toEqual(web);
    expect(desktop.versions[1]).toEqual(LEGACY_REVISION);
  });
});

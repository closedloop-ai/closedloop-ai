import { webcrypto } from "node:crypto";
import { BranchCommentsState } from "@repo/api/src/types/branch";
import { BRANCH_LIST_SERVER_PAGE_SIZE } from "@repo/api/src/types/branch-list-contract";
import { CommentSurface, ThreadSource } from "@repo/api/src/types/comment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import {
  artifactCommentsResponseSchema,
  commentApiPaths,
} from "@repo/api/src/types/comment-thread-dto";
import { parseBranchServerPageResponse } from "@repo/app/branches/data-source/branch-server-page-response";
import {
  capabilitiesFor,
  traceAnchor,
} from "@repo/app/shared/components/comments/comments-pane.fixtures";
import {
  createFixtureFetch,
  type FixtureRoute,
} from "@repo/app/shared/storybook/fixture-fetch";
import {
  branchListCursorKey,
  branchListOffsetRead,
} from "@repo/lib/branches/branch-list-offset-page";
import { describe, expect, it, vi } from "vitest";
import {
  agentComponentList,
  agentComponentsFixture,
  agentsApiRoutes,
  agentsListRoute,
} from "../stories/surfaces-v2/fixtures/agents-fixtures";
import {
  branchCommentsFixture,
  branchDetailFixture,
  branchDetailRoutes,
} from "../stories/surfaces-v2/fixtures/branch-detail-fixtures";
import { branchContinuationRoutes } from "../stories/surfaces-v2/fixtures/branches-list-fixtures";
import {
  artifactLinksFixture,
  documentDetailRoutes,
  prdDetailFixture,
} from "../stories/surfaces-v2/fixtures/document-detail-fixtures";

const ORIGIN = "http://localhost";

async function read(routes: FixtureRoute[], path: string): Promise<unknown> {
  const response = await createFixtureFetch(routes)(`${ORIGIN}${path}`);
  const envelope = (await response.json()) as { data: unknown };
  return envelope.data;
}

describe("branches continuation route", () => {
  it("serves a signed second page on the original clock", async () => {
    vi.stubGlobal("crypto", webcrypto);
    try {
      const first = parseBranchServerPageResponse(
        await read(branchContinuationRoutes, "/branches")
      );
      const offsetCursor = first.pageInfo?.continuation?.nextCursor;
      const clock = first.pageInfo?.now;
      if (!(offsetCursor && clock)) {
        throw new Error("Expected a Branches continuation in the fixture");
      }
      const decoded = await branchListOffsetRead(
        { limit: BRANCH_LIST_SERVER_PAGE_SIZE, offsetCursor },
        ["storybook", "branches"],
        await branchListCursorKey("storybook-branches-cursor"),
        new Date(clock)
      );
      const query = new URLSearchParams({ offsetCursor });
      const second = parseBranchServerPageResponse(
        await read(branchContinuationRoutes, `/branches?${query}`)
      );
      const ids = new Set(
        [...first.items, ...second.items].map(({ id }) => id)
      );

      expect(first.items).toHaveLength(BRANCH_LIST_SERVER_PAGE_SIZE);
      expect(decoded).toMatchObject({
        evaluationNow: new Date(clock),
        offset: BRANCH_LIST_SERVER_PAGE_SIZE,
      });
      expect(second.pageInfo).toMatchObject({
        now: first.pageInfo?.now,
        offset: BRANCH_LIST_SERVER_PAGE_SIZE,
        continuation: {},
      });
      expect(ids.size).toBe(first.total);
      expect(second.hasMore).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("agents list route", () => {
  it("answers the current window without endDate and the preceding window with it", async () => {
    const current = agentComponentsFixture.slice(0, 2);
    const preceding = agentComponentsFixture.slice(2, 3);
    const route = agentsListRoute(current, preceding);
    expect(await read([route], "/agent-components")).toEqual(
      agentComponentList(current)
    );
    expect(await read([route], "/agent-components?endDate=2026-10-01")).toEqual(
      agentComponentList(preceding)
    );
  });

  it("uses the current list for the preceding window when none is given", async () => {
    const current = agentComponentsFixture.slice(0, 1);
    expect(
      await read([agentsListRoute(current)], "/agent-components?endDate=x")
    ).toEqual(agentComponentList(current));
  });

  it("scales the preceding inventory down to about four fifths of the current use", async () => {
    const now = (await read(agentsApiRoutes, "/agent-components")) as {
      items: { invocations: number | null }[];
    };
    const before = (await read(
      agentsApiRoutes,
      "/agent-components?endDate=2026-10-01"
    )) as { items: { invocations: number | null }[] };
    expect(before.items).toHaveLength(now.items.length);
    now.items.forEach((item, index) => {
      const prior = before.items[index]?.invocations;
      expect(prior).toBe(
        item.invocations === null ? null : Math.round(item.invocations * 0.8)
      );
    });
  });
});

describe("branch detail routes", () => {
  const routes = branchDetailRoutes();

  it("serves unified Branch and Session collections with separate artifact identities", async () => {
    const branch = artifactCommentsResponseSchema.parse(
      await read(
        routes,
        commentApiPaths.artifactComments(
          branchDetailFixture.artifactId ?? branchDetailFixture.id
        )
      )
    );
    const session = artifactCommentsResponseSchema.parse(
      await read(routes, commentApiPaths.artifactComments("s1"))
    );
    expect(branch.artifactId).toBe(branchDetailFixture.artifactId);
    expect(branch.threads).toHaveLength(1);
    expect(branch.threads[0]).toMatchObject({
      source: ThreadSource.Github,
      anchor: { kind: CommentAnchorKind.Artifact },
      provider: { repositoryFullName: "owner/repo", pullRequestNumber: 1270 },
      permissions: { canEdit: false, canDelete: false },
    });
    expect(session.artifactId).toBe("session-artifact-s1");
    expect(session.threads).toEqual([]);
    expect(branch.capabilities).toEqual(
      capabilitiesFor(CommentPolicyKey.NativeBranch)
    );
  });

  it("keeps an empty Sessions fixture empty in its trace population too", async () => {
    const empty = branchDetailRoutes({
      ...branchDetailFixture,
      sessions: [],
      sessionIds: [],
    });
    expect(
      await read(empty, `/branches/${branchDetailFixture.id}/trace`)
    ).toMatchObject({
      items: [],
      traceState: { qualifyingSessionCount: 0, sessions: [] },
    });
  });

  it("keeps provider threads and continuation out of the native Branch timeline collection", async () => {
    const scoped = branchDetailRoutes(
      branchDetailFixture,
      branchCommentsFixture(BranchCommentsState.OverLimitTruncated)
    );
    const path = commentApiPaths.artifactComments(
      branchDetailFixture.artifactId ?? branchDetailFixture.id
    );
    const timeline = artifactCommentsResponseSchema.parse(
      await read(scoped, `${path}?surface=${CommentSurface.BranchTimeline}`)
    );
    expect(timeline.threads).toEqual([]);
    expect(timeline.nextCursor).toBeNull();
    const details = artifactCommentsResponseSchema.parse(
      await read(scoped, `${path}?surface=${CommentSurface.BranchDetail}`)
    );
    expect(details.threads).toHaveLength(1);
    expect(details.threads[0]?.provider).toMatchObject({
      repositoryFullName: "owner/repo",
      pullRequestNumber: 1270,
    });
    expect(details.nextCursor).toBe("provider-page-2");
  });

  it("round trips a native timeline thread without putting it in the Branch detail collection", async () => {
    const scoped = branchDetailRoutes();
    const path = commentApiPaths.artifactComments(
      branchDetailFixture.artifactId ?? branchDetailFixture.id
    );
    const response = await createFixtureFetch(scoped)(`${ORIGIN}${path}`, {
      method: "POST",
      body: JSON.stringify({
        body: "Keep the native timeline separate from the selected pull request.",
        anchor: traceAnchor("native timeline", { sessionId: "s1" }),
        surface: CommentSurface.BranchTimeline,
        clientId: "storybook-native-timeline-thread",
      }),
    });
    expect(response.status).toBe(200);
    const timeline = artifactCommentsResponseSchema.parse(
      await read(scoped, `${path}?surface=${CommentSurface.BranchTimeline}`)
    );
    expect(timeline.threads).toHaveLength(1);
    expect(timeline.threads[0]).toMatchObject({
      source: ThreadSource.Native,
      surface: CommentSurface.BranchTimeline,
      permissions: { canResolve: false, canReopen: false },
    });
    expect(timeline.capabilities).toEqual(
      capabilitiesFor(CommentPolicyKey.NativeBranch)
    );
    const details = artifactCommentsResponseSchema.parse(
      await read(scoped, `${path}?surface=${CommentSurface.BranchDetail}`)
    );
    expect(details.threads.map((thread) => thread.source)).toEqual([
      ThreadSource.Github,
    ]);
  });

  it("exposes the provider continuation, then finishes its next page", async () => {
    const truncated = branchDetailRoutes(
      branchDetailFixture,
      branchCommentsFixture(BranchCommentsState.OverLimitTruncated)
    );
    const path = commentApiPaths.artifactComments(
      branchDetailFixture.artifactId ?? branchDetailFixture.id
    );
    const first = artifactCommentsResponseSchema.parse(
      await read(truncated, path)
    );
    expect(first.threads).toHaveLength(1);
    expect(first.nextCursor).toBe("provider-page-2");
    const second = artifactCommentsResponseSchema.parse(
      await read(truncated, `${path}?cursor=${first.nextCursor}`)
    );
    expect(second.threads).toEqual([]);
    expect(second.nextCursor).toBeNull();
  });

  it.each([
    [BranchCommentsState.ProviderError, 503],
    [BranchCommentsState.ForbiddenMismatch, 403],
  ])(
    "answers unified collection failure %s with status %i",
    async (state, status) => {
      const failed = branchDetailRoutes(
        branchDetailFixture,
        branchCommentsFixture(state)
      );
      const response = await createFixtureFetch(failed)(
        `${ORIGIN}${commentApiPaths.artifactComments(branchDetailFixture.artifactId ?? branchDetailFixture.id)}`
      );
      expect(response.status).toBe(status);
    }
  );
  it("answers the branch itself and stamps its id on the trace", async () => {
    expect(await read(routes, `/branches/${branchDetailFixture.id}`)).toEqual(
      JSON.parse(JSON.stringify(branchDetailFixture))
    );
    const trace = (await read(
      routes,
      `/branches/${branchDetailFixture.id}/trace`
    )) as { branchId: string };
    expect(trace.branchId).toBe(branchDetailFixture.id);
  });
});

describe("document detail routes", () => {
  it("resolves links for an empty artifact id when the query omits it", async () => {
    const [template] = artifactLinksFixture;
    if (!template) {
      throw new Error("artifactLinksFixture is empty");
    }
    const blank = { ...template, id: "link-blank", sourceId: "" };
    const other = { ...template, id: "link-other", sourceId: "other" };
    const routes = documentDetailRoutes(prdDetailFixture, {
      links: [blank, other],
    });
    expect(await read(routes, "/artifact-links/resolved")).toEqual([
      JSON.parse(JSON.stringify(blank)),
    ]);
  });
});

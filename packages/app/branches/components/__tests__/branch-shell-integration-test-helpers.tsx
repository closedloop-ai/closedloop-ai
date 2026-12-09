import type { BranchPageDetail } from "@repo/api/src/types/branch";
import {
  BranchTraceCompletenessState,
  BranchTraceSessionHydrationState,
  type MergedTraceItem,
} from "@repo/api/src/types/branch-trace";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import { CommentsPaneOpenKey } from "@repo/app/shared/components/comments/use-comments-pane-state";
import { createCommentsHttpFixture } from "@repo/app/shared/storybook/comments-http-fixture";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { type RenderResult, render as rtlRender } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import type { BranchesDataSource } from "../../data-source/branches-data-source";
import { BranchesDataSourceProvider } from "../../data-source/provider";
import {
  makeCommentsResponse,
  makeDetail as makeDetailFixture,
  makeSelectedPullRequest,
} from "./branch-detail-page.fixtures";

const TRACE_FIXTURE: MergedTraceItem[] = [
  {
    actorName: "Test User",
    cumCostUsd: null,
    sessionId: "s1",
    t: "2026-06-17T10:00:00.000Z",
    tMs: 0,
    text: "done",
    type: "say",
  },
];
export const traceFixtureByBranch = new Map<
  string,
  readonly MergedTraceItem[]
>();
export let commentsApi = createCommentsHttpFixture({});
export const fakeBranchesSource: BranchesDataSource = {
  scope: "test",
  list: () => Promise.reject(new Error("list unused")),
  detail: () => Promise.reject(new Error("detail unused")),
  comments: (id) => Promise.resolve(makeCommentsResponse(id)),
  trace: (id) => {
    const items = [...(traceFixtureByBranch.get(id) ?? TRACE_FIXTURE)];
    const sessionIds = [...new Set(items.map((item) => item.sessionId))];
    return Promise.resolve({
      aggregateCompleteness: {
        state: BranchTraceCompletenessState.Complete,
      },
      completeness: { state: BranchTraceCompletenessState.Complete },
      items,
      qualifyingSessionCount: sessionIds.length,
      sessions: sessionIds.map((sessionId) => ({
        identity: {
          artifactId: sessionId,
          name: null,
          navigableRef: sessionId,
          slug: null,
        },
        state: BranchTraceSessionHydrationState.Loaded,
      })),
    });
  },
  usage: () => Promise.reject(new Error("usage unused")),
  analytics: () => Promise.reject(new Error("analytics unused")),
};

export function resetBranchShellTestState() {
  traceFixtureByBranch.clear();
  commentsApi = createCommentsHttpFixture({
    "artifact-b-1": {
      artifactId: "artifact-b-1",
      policyKey: CommentPolicyKey.NativeBranch,
    },
    "artifact-b-2": {
      artifactId: "artifact-b-2",
      policyKey: CommentPolicyKey.NativeBranch,
    },
    s1: {
      artifactId: "session-artifact-s1",
      policyKey: CommentPolicyKey.NativeSession,
    },
    s2: {
      artifactId: "session-artifact-s2",
      policyKey: CommentPolicyKey.NativeSession,
    },
  });
  globalThis.localStorage.clear();
  globalThis.localStorage.setItem(CommentsPaneOpenKey.BranchArtifact, "false");
  globalThis.localStorage.setItem(CommentsPaneOpenKey.BranchSessions, "false");
}

export function renderBranchShell(
  ui: ReactElement,
  { tab }: { tab?: string } = {}
): RenderResult {
  const path = tab ? `/branches/b-1?tab=${tab}` : "/branches/b-1";
  const navigation = createMemoryNavigation({
    initialPath: path,
    orgSlug: "org-test",
  });
  return rtlRender(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders
        apiRoutes={[
          ...commentsApi.routes,
          {
            method: "GET",
            path: "/branches/*",
            status: 503,
            respond: () => ({}),
          },
        ]}
        navigationAdapter={navigation.adapter}
      >
        <BranchesDataSourceProvider dataSource={fakeBranchesSource}>
          {children}
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    ),
  });
}

export function makeDetail(overrides: Partial<BranchPageDetail> = {}) {
  const detail = makeDetailFixture({
    selectedPullRequest: makeSelectedPullRequest(),
    ...overrides,
  });
  return {
    ...detail,
    artifactId: detail.artifactId ?? `artifact-${detail.id}`,
  };
}

import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  type ComponentVersion,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { FORKED_FROM_LABEL } from "@repo/app/agents/components/workspace/agent-detail-definition-panel";
import type { AgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { VERSION_PUBLISHED_TOAST } from "@repo/app/documents/lib/version-publish-copy";
import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  API_ORIGIN,
  createHarness,
} from "../../../../../test/cloud-api-fetch-ipc-test-harness";
import { createDesktopCloudApiAdapter } from "../../../shared-agent-sessions/cloud-api-adapter";
import type { DesktopApi } from "../../../types/desktop-api";

const toastMocks = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@closedloop-ai/design-system/components/ui/sonner", () => ({
  toast: toastMocks,
}));
vi.mock("../optimization-analytics-panel", () => ({
  OptimizationAnalyticsPanel: () => null,
}));
vi.mock("../../../navigation/detail-title-context", () => ({
  usePublishDetailTitle: () => undefined,
}));

import { AgentDetailView } from "../agent-detail-view";

const SLUG = "subagent::reviewer";
const CURRENT_HASH = "aaaaaaaa11111111";
const CURRENT_TEXT = "Installed reviewer body.";
const FORK_HASH = "f0f0f0f0f0f0f0f0";
const EDITED_TEXT = `${CURRENT_TEXT} Edited.`;

const CURRENT_REVISION: ComponentVersion = {
  hash: CURRENT_HASH,
  source: "acme/repo",
  format: "md",
  createdAt: "2026-06-01T00:00:00.000Z",
  isCurrent: true,
  content: CURRENT_TEXT,
};
const FORK_REVISION: ComponentVersion = {
  ...CURRENT_REVISION,
  hash: FORK_HASH,
  isCurrent: false,
  content: EDITED_TEXT,
  forkedFromHash: CURRENT_HASH,
};

function makeDetail(versions: ComponentVersion[]): AgentComponentDetail {
  return {
    id: "uuid-desktop-edit",
    slug: SLUG,
    name: "Reviewer",
    kind: AgentComponentKind.Subagent,
    sourceType: SourceType.Repo,
    source: "acme/repo",
    harness: Harness.Claude,
    invocations: 1,
    sessions: 1,
    locPerDollar: 1,
    trend: [1],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-06-01T00:00:00.000Z",
    properties: { path: "/agents/reviewer.md", format: "md" },
    prompt: CURRENT_TEXT,
    versions,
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
}

afterEach(() => {
  cleanup();
});

describe("Desktop Definition publish → cloud adapter → main handler", () => {
  it("posts the edit, forked from the viewed revision, over the authenticated cloud bridge", async () => {
    const calls: { url: URL; init: RequestInit }[] = [];
    const main = createHarness({
      fetchImpl: (url, init) => {
        calls.push({ url, init });
        const data = init.method === "POST" ? { hash: FORK_HASH } : [];
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, data }), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        );
      },
    });
    const writes = () =>
      calls.filter((c) => (c.init.method ?? "GET") !== "GET");
    const adapter = createDesktopCloudApiAdapter({
      cloudApiFetch: main.invoke,
    } as Pick<DesktopApi, "cloudApiFetch"> as DesktopApi);
    const dataSource: AgentComponentsDataSource = {
      scope: "desktop-definition-publish",
      honorsDateWindow: false,
      list: () => Promise.reject(new Error("list unused")),
      detail: () =>
        Promise.resolve(
          makeDetail(
            writes().length > 0
              ? [FORK_REVISION, CURRENT_REVISION]
              : [CURRENT_REVISION]
          )
        ),
    };
    render(
      <AppCoreStoryProviders enabledFlags={[]}>
        <ApiAdapterProvider adapter={adapter}>
          <AgentComponentsDataSourceProvider dataSource={dataSource}>
            <AgentDetailView agentSlug={SLUG} backHref="#/agents" />
          </AgentComponentsDataSourceProvider>
        </ApiAdapterProvider>
      </AppCoreStoryProviders>
    );

    const editor = await screen.findByRole("textbox", { name: "Definition" });
    fireEvent.change(editor, { target: { value: EDITED_TEXT } });
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    const [call] = writes();
    if (!call) {
      throw new Error("the publish never reached the main-process handler");
    }
    expect(call.url.toString()).toBe(
      `${API_ORIGIN}/agent-components/${encodeURIComponent(SLUG)}/versions`
    );
    expect(call.init.method).toBe("POST");
    expect(JSON.parse(String(call.init.body))).toEqual({
      content: EDITED_TEXT,
      forkedFromHash: CURRENT_HASH,
    });
    expect((call.init.headers as Headers).get("authorization")).toBe(
      "Bearer real-access-token"
    );
    expect(
      await screen.findByText(`${FORKED_FROM_LABEL} Current · #aaaaaaa`)
    ).toBeTruthy();
    expect(toastMocks.success).toHaveBeenCalledWith(VERSION_PUBLISHED_TOAST);
  });
});

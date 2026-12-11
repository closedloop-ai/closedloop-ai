import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  type ComponentVersion,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { FORKED_FROM_LABEL } from "@repo/app/agents/components/workspace/agent-detail-definition-panel";
import { AGENT_DETAIL_FIELD_LABELS } from "@repo/app/agents/components/workspace/agent-detail-details";
import {
  DetailsTabGroupId,
  detailsTabGroupSelector,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  API_ORIGIN,
  createHarness,
} from "../../../../../test/cloud-api-fetch-ipc-test-harness";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import type { SyncConsentRecord } from "../../../../shared/sync-consent";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import type { DesktopAuthState } from "../../../types/desktop-api";

vi.mock("../optimization-analytics-panel", () => ({
  OptimizationAnalyticsPanel: () => null,
}));
vi.mock("../../../navigation/detail-title-context", () => ({
  usePublishDetailTitle: () => undefined,
}));

import { AgentDetailView } from "../agent-detail-view";

const SLUG = "subagent::reviewer";
const DETAIL_PATH = `/agent-components/${encodeURIComponent(SLUG)}`;
const VERSIONS_PATH = `${DETAIL_PATH}/versions`;
const CURRENT_HASH = "aaaaaaaa11111111";
const WEB_FORK_HASH = "bbbbbbbb22222222";
const DESKTOP_FORK_HASH = "cccccccc33333333";
const LOCAL_ONLY_HASH = "dddddddd44444444";
const CURRENT_TEXT = "Installed reviewer body.";
const WEB_FORK_TEXT = "Reviewer body forked on web.";
const LOCAL_TEXT = "Local-only reviewer body.";

const SIGNED_IN: DesktopAuthState = {
  status: DesktopAuthStatus.Authenticated,
  userId: "user-1",
  organizationId: "org-1",
};
const SIGNED_OUT: DesktopAuthState = {
  status: DesktopAuthStatus.SignedOut,
  userId: null,
  organizationId: null,
};
const CONSENTED: SyncConsentRecord = {
  tier: "full",
  organizationId: "org-1",
  bound: true,
};

Element.prototype.scrollIntoView ??= () => undefined;

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

function version(
  hash: string,
  content: string,
  overrides: Partial<ComponentVersion> = {}
): ComponentVersion {
  return {
    hash,
    source: "acme/repo",
    format: "md",
    createdAt: "2026-06-01T00:00:00.000Z",
    isCurrent: false,
    content,
    ...overrides,
  };
}

function makeDetail(versions: ComponentVersion[]): AgentComponentDetail {
  const current = versions.find((v) => v.isCurrent);
  return {
    id: "uuid-desktop-cloud-read",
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
    prompt: current?.content ?? null,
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

function cloudVersions(): ComponentVersion[] {
  return [
    version(WEB_FORK_HASH, WEB_FORK_TEXT, {
      forkedFromHash: CURRENT_HASH,
      createdAt: "2026-07-01T00:00:00.000Z",
    }),
    version(CURRENT_HASH, CURRENT_TEXT, { isCurrent: true }),
  ];
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function cloudApi() {
  let family = cloudVersions();
  const upstream: { url: URL; init: RequestInit }[] = [];
  const main = createHarness({
    fetchImpl: (url, init) => {
      upstream.push({ url, init });
      if (url.pathname === VERSIONS_PATH && init.method === "POST") {
        family = [
          version(DESKTOP_FORK_HASH, JSON.parse(String(init.body)).content, {
            forkedFromHash: CURRENT_HASH,
            createdAt: "2026-08-01T00:00:00.000Z",
          }),
          ...family,
        ];
        return Promise.resolve(jsonResponse({ hash: DESKTOP_FORK_HASH }));
      }
      if (url.pathname === DETAIL_PATH) {
        return Promise.resolve(jsonResponse(makeDetail(family)));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ success: false }), { status: 404 })
      );
    },
  });
  return { invoke: main.invoke, upstream };
}

function installDesktopApi(
  auth: DesktopAuthState,
  cloudApiFetch: (request: unknown) => Promise<unknown>
) {
  const getAgentComponentDetail = vi.fn(async () =>
    makeDetail([version(LOCAL_ONLY_HASH, LOCAL_TEXT, { isCurrent: true })])
  );
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getDesktopAuthState: vi.fn(() => Promise.resolve(auth)),
      onDesktopAuthStateChanged: vi.fn(() => () => {}),
      getSyncConsentRecord: vi.fn(() => Promise.resolve(CONSENTED)),
      cloudApiFetch,
      db: { getAgentComponentDetail },
    },
  });
  return { getAgentComponentDetail };
}

function renderDetail(): void {
  const navigation = createMemoryNavigation({ orgSlug: "org-test" });
  const wrap = (node: ReactNode) => (
    <DesktopAppCoreProvider>
      <NavigationProvider adapter={navigation.adapter}>
        {node}
      </NavigationProvider>
    </DesktopAppCoreProvider>
  );
  render(wrap(<AgentDetailView agentSlug={SLUG} backHref="#/agents" />));
}

async function definitionText(): Promise<string> {
  const editor = await screen.findByRole("textbox", { name: "Definition" });
  return (editor as HTMLTextAreaElement).value;
}

async function openRevisions(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("combobox"));
  return screen.findByRole("listbox");
}

afterEach(() => {
  cleanup();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("Desktop agent-component detail reads the cloud when signed in (R1)", () => {
  it("shows the cloud family, including a fork authored on web, not local SQLite", async () => {
    const main = cloudApi();
    installDesktopApi(SIGNED_IN, main.invoke);
    renderDetail();

    expect(await definitionText()).toBe(CURRENT_TEXT);
    const options = within(await openRevisions()).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      `Rev 2 · #${WEB_FORK_HASH.slice(0, 7)}`,
      `Current · #${CURRENT_HASH.slice(0, 7)}`,
    ]);
    const [webFork] = options;
    if (!webFork) {
      throw new Error("the web-authored fork is not in the revision list");
    }
    fireEvent.click(webFork);
    expect(await definitionText()).toBe(WEB_FORK_TEXT);
    expect(
      screen.getByText(
        `${FORKED_FROM_LABEL} Current · #${CURRENT_HASH.slice(0, 7)}`
      )
    ).toBeTruthy();
    const detailRead = main.upstream.find(
      (call) => call.url.pathname === DETAIL_PATH
    );
    if (!detailRead) {
      throw new Error("the detail read never reached the main-process handler");
    }
    expect(detailRead.url.toString()).toBe(`${API_ORIGIN}${DETAIL_PATH}`);
    expect((detailRead.init.headers as Headers).get("authorization")).toBe(
      "Bearer real-access-token"
    );
  });

  it("lists a revision published from desktop once the publish settles", async () => {
    const main = cloudApi();
    installDesktopApi(SIGNED_IN, main.invoke);
    renderDetail();

    const editor = await screen.findByRole("textbox", { name: "Definition" });
    fireEvent.change(editor, { target: { value: `${CURRENT_TEXT} Edited.` } });
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));

    await waitFor(() =>
      expect(screen.getByRole("combobox").textContent).toContain(
        `Rev 3 · #${DESKTOP_FORK_HASH.slice(0, 7)}`
      )
    );
    expect(await definitionText()).toBe(`${CURRENT_TEXT} Edited.`);
  });

  it("renders the shared Details sections on a flat tab body", async () => {
    installDesktopApi(SIGNED_OUT, cloudApi().invoke);
    renderDetail();

    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Details" }), {
      button: 0,
    });
    const group = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        detailsTabGroupSelector(DetailsTabGroupId.AgentDetails)
      );
      if (!element) {
        throw new Error("the shared Details sections have not rendered");
      }
      return element;
    });
    expect(group.closest('[data-artifact-frame="framed"]')).toBeNull();
    expect(
      within(group).getByText(AGENT_DETAIL_FIELD_LABELS.type)
    ).toBeTruthy();
  });

  it("keeps the local-only view when signed out", async () => {
    const main = cloudApi();
    const { getAgentComponentDetail } = installDesktopApi(
      SIGNED_OUT,
      main.invoke
    );
    renderDetail();

    expect(await definitionText()).toBe(LOCAL_TEXT);
    expect(getAgentComponentDetail).toHaveBeenCalledWith(SLUG);
    expect(
      main.upstream.some((call) => call.url.pathname === DETAIL_PATH)
    ).toBe(false);
  });
});

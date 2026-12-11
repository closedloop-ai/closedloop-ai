/**
 * @description ISS-5567: the session's Branch row, exercised through BOTH
 * shells' adapters. Since the session shell (ISS-13145) it is the branch's row
 * in the Details tab's linked-artifacts table, under the Branch group.
 *
 * The row's link gate is a route id on the branch plus a `getBranchHref`
 * builder (`session-linked-artifact-groups.ts`). Desktop supplied the builder
 * but never the id, so the same session linked on web and rendered inert text
 * on desktop.
 *
 * What this file actually pins, and what it does NOT:
 *  - It drives the REAL desktop wrapper (`SessionDetailView`), so the desktop
 *    href under assertion is the one the shipped shell builds, and it is
 *    round-tripped through `matchRoute` to prove it addresses the branch rather
 *    than merely looking like a URL.
 *  - The "web" side is the shared pane plus a builder matching the contract
 *    `apps/app`'s session-detail page passes. `apps/desktop` cannot import
 *    `apps/app`, so the REAL web builder is pinned by that page's own test
 *    (`apps/app/app/(authenticated)/[orgSlug]/sessions/[id]/__tests__/page.test.tsx`);
 *    this file is not coverage for it.
 *  - The cross-surface invariant it can genuinely fail on is AGREEMENT at both
 *    poles: with a route id both shells link, and without one both go inert. The
 *    second pole is the load-bearing half — a relaxed shared gate (dropping the
 *    `branchArtifactId` term) would let the WEB render a link with no
 *    destination while desktop looks unchanged.
 *  - Resolver correctness — where the desktop id comes from and when it is
 *    withheld — is NOT covered here; the payload is supplied by the IPC stub.
 *    That burden is carried by `apps/desktop/test/session-detail-branch-route.test.ts`.
 */
import { encodeBranchId } from "@repo/api/src/types/branch";
import { ReadSource } from "@repo/api/src/types/read-source";
import { AgentSessionShellView } from "@repo/app/agents/components/detail/agent-session-shell-view";
import { createSessionResolvedBranchLinks } from "@repo/app/agents/components/detail/session-linked-branches-fixture";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab";
import { NavReferrerSurface } from "@repo/app/shared/lib/nav-referrer";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  act,
  configure,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { DESKTOP_SESSION_DETAIL_READ_SOURCE_FEATURE_FLAG_KEY } from "../../../../shared/feature-flags";
import { deferredDomDumpElementError } from "../../../__tests__/deferred-dom-dump-element-error";
import { matchRoute } from "../../../navigation/route-table";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import {
  DesktopAppCoreProvider,
  useDesktopAppCoreMode,
} from "../../../shared-agent-sessions/desktop-app-core-provider";
import type { DesktopAuthState } from "../../../types/desktop-api";
import { SessionDetailView } from "../SessionDetailView";
import { SessionReadSourceTopbarAction } from "../session-read-source-topbar-action";
import {
  type BranchRowSample,
  branchRowAnchor,
  branchRowName,
  stopBranchRowWatchers,
  watchBranchRow,
} from "./fixtures/branch-row-watcher";
import { sessionDetail } from "./fixtures/session-detail-fixture";

const { searchParamsMock } = vi.hoisted(() => ({ searchParamsMock: vi.fn() }));

const originalOnLine = Object.getOwnPropertyDescriptor(
  window.navigator,
  "onLine"
);

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: searchParamsMock,
}));

/**
 * Testing Library's `configure` mutates module-global state, so this budget is
 * file-wide whatever scope it is written in — both describes below drive the
 * same heavy session-detail render and both want it.
 *
 * `testTimeout` then has to stay clear of that budget rather than match it.
 * Vitest's 5s default against a 5s settle is a dead heat Vitest wins, which
 * swaps Testing Library's "Unable to find element by: ..." for a bare "Test
 * timed out" and loses the name of the element that never arrived. The deepest
 * chain here is `branchRowHref()`'s settle inside the caller's own `waitFor`,
 * so the deadline has to clear consecutive budgets, not one.
 */
const ASYNC_SETTLE_TIMEOUT_MS = 5000;
const TEST_TIMEOUT_MS = 30_000;

configure({
  asyncUtilTimeout: ASYNC_SETTLE_TIMEOUT_MS,
  getElementError: deferredDomDumpElementError,
});
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS });

const SESSION_ID = "branch-link-session";
const REPO_FULL_NAME = "closedloop-ai/closedloop-ai";
const BRANCH_NAME = "feat/fea-1943-session-details-local-data";
const ORG_SLUG = "closedloop-ai";
const DESKTOP_BRANCH_ID = encodeBranchId({
  repoFullName: REPO_FULL_NAME,
  branchName: BRANCH_NAME,
});
const CLOUD_BRANCH_ARTIFACT_ID = "019fddd3-0fcc-713a-8f76-a770fdfdb947";
const RESOLVED_LINKS_PATH = /^\/artifact-links\/resolved(?:\?|$)/;

/** The shared pane's settled not-found state (`SessionDetailNotFound`). */
const SESSION_NOT_FOUND_TEXT = /session not found/i;

const RETRACTION_PROBE_UPDATES = 3;

function branchLinkSession(branchArtifactId?: string) {
  return sessionDetail({
    id: SESSION_ID,
    name: "Branch Link Session",
    overrides: {
      branch: BRANCH_NAME,
      ...(branchArtifactId ? { branchArtifactId } : {}),
    },
    status: "active",
  });
}

function installDesktopApi(branchArtifactId?: string) {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      agentSessionsApi: {
        analytics: vi.fn(async () => null),
        detail: vi.fn(async () => branchLinkSession(branchArtifactId)),
        list: vi.fn(async () => ({ items: [], total: 0 })),
        usage: vi.fn(async () => null),
      },
      db: {
        getSubAgents: vi.fn(),
        getTools: vi.fn(),
        getWorkflowData: vi.fn(),
      },
      getRuntimeStatus: vi.fn(() => new Promise(() => undefined)),
    },
  });
}

function authenticatedSnapshot(): DesktopAuthState {
  return {
    organizationId: "org-1",
    status: DesktopAuthStatus.Authenticated,
    userId: "user-1",
  };
}

function installDeferredAuthenticatedOffline(): {
  settle: () => Promise<void>;
  goOnline: () => Promise<void>;
} {
  const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  Object.assign(window.desktopApi, {
    getDesktopAuthState: vi.fn(() => gate.then(authenticatedSnapshot)),
  });
  return {
    goOnline: async () => {
      onLine.mockReturnValue(true);
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        await Promise.resolve();
      });
    },
    settle: async () => {
      release?.();
      await act(async () => {
        await gate;
      });
    },
  };
}

function installAuthPushChannel(): {
  emit: (next?: DesktopAuthState) => Promise<void>;
} {
  let push: ((next: DesktopAuthState) => void) | undefined;
  Object.assign(window.desktopApi, {
    onDesktopAuthStateChanged: (onChange: (next: DesktopAuthState) => void) => {
      push = onChange;
      return () => {
        push = undefined;
      };
    },
  });
  return {
    emit: async (next = authenticatedSnapshot()) => {
      if (!push) {
        throw new Error(
          "auth push channel has no subscriber — the emitted update would be a no-op"
        );
      }
      const emitPush = push;
      await act(async () => {
        emitPush(next);
        await Promise.resolve();
      });
    },
  };
}

function installCloudSessionRead(): { emit: () => Promise<void> } {
  const snapshot = (): DesktopAuthState => ({
    organizationId: null,
    status: DesktopAuthStatus.Authenticated,
    userId: "user-1",
  });
  Object.assign(window.desktopApi, {
    // The cloud read draws the Branch row from the session's resolved links.
    cloudApiFetch: vi.fn((request: { path: string }) =>
      Promise.resolve({
        kind: "response" as const,
        status: 200,
        statusText: "OK",
        headers: [["content-type", "application/json"]] as [string, string][],
        bodyText: JSON.stringify({
          success: true,
          data: RESOLVED_LINKS_PATH.test(request.path)
            ? {
                items: createSessionResolvedBranchLinks(SESSION_ID, [
                  BRANCH_NAME,
                ]),
              }
            : branchLinkSession(CLOUD_BRANCH_ARTIFACT_ID),
        }),
      })
    ),
    getDesktopAuthState: vi.fn(() => Promise.resolve(snapshot())),
  });
  const channel = installAuthPushChannel();
  return { emit: () => channel.emit(snapshot()) };
}

function installFlippableAuth(): {
  signIn: () => Promise<void>;
  emit: () => Promise<void>;
} {
  let current: DesktopAuthState = {
    organizationId: null,
    status: DesktopAuthStatus.SignedOut,
    userId: null,
  };
  Object.assign(window.desktopApi, {
    getDesktopAuthState: vi.fn(() => Promise.resolve(current)),
  });
  const channel = installAuthPushChannel();
  return {
    emit: () => channel.emit({ ...current }),
    signIn: async () => {
      current = authenticatedSnapshot();
      await channel.emit(current);
    },
  };
}

function withProviders(ui: React.ReactElement) {
  return (
    <DesktopAppCoreProvider>
      <NavigationProvider
        adapter={createMemoryNavigation({ initialPath: "/sessions" }).adapter}
      >
        {ui}
      </NavigationProvider>
    </DesktopAppCoreProvider>
  );
}

/** The Branch row's href, or null when the row rendered as plain text. */
async function branchRowHref(): Promise<string | null> {
  const name = await waitFor(() => {
    const drawn = branchRowName(BRANCH_NAME);
    if (!drawn) {
      throw new Error("Branch row not found");
    }
    return drawn;
  });
  return name.closest("a[href]")?.getAttribute("href") ?? null;
}

function renderWebShell(branchArtifactId?: string) {
  return render(
    withProviders(
      <AgentSessionShellView
        backHref="/sessions"
        getBranchHref={(id) =>
          `/${ORG_SLUG}/branches/${id}?from=${NavReferrerSurface.Session}`
        }
        isLoading={false}
        session={branchLinkSession(branchArtifactId)}
      />
    )
  );
}

function renderDesktopShell() {
  return render(
    withProviders(
      <SessionDetailView backHref="/sessions" sessionId={SESSION_ID} />
    )
  );
}

function AppCoreModeProbe() {
  return <span data-testid="app-core-mode">{useDesktopAppCoreMode()}</span>;
}

function renderDesktopShellWithModeProbe() {
  return render(
    withProviders(
      <>
        <AppCoreModeProbe />
        <SessionDetailView backHref="/sessions" sessionId={SESSION_ID} />
      </>
    )
  );
}

describe("ISS-5567: the shared Branch-row link gate, through both shells", () => {
  beforeEach(() => {
    searchParamsMock.mockReset();
    searchParamsMock.mockReturnValue(new URLSearchParams({ tab: "details" }));
    // Both renders mount `DesktopAppCoreProvider`, which builds its data sources
    // off `window.desktopApi` — install it before the first render.
    installDesktopApi();
  });

  afterEach(() => {
    stopBranchRowWatchers();
    vi.restoreAllMocks();
    if (originalOnLine) {
      Object.defineProperty(window.navigator, "onLine", originalOnLine);
    } else {
      Reflect.deleteProperty(window.navigator, "onLine");
    }
  });

  it("links the Branch row on both shells when the session carries a route id", async () => {
    const web = renderWebShell(CLOUD_BRANCH_ARTIFACT_ID);
    const webHref = await branchRowHref();
    web.unmount();

    installDesktopApi(DESKTOP_BRANCH_ID);
    renderDesktopShell();
    await waitFor(async () => expect(await branchRowHref()).not.toBeNull());
    const desktopHref = await branchRowHref();

    expect({ desktop: desktopHref, web: webHref }).toEqual({
      desktop: `/branches/${encodeURIComponent(DESKTOP_BRANCH_ID)}?from=${NavReferrerSurface.Session}`,
      web: `/${ORG_SLUG}/branches/${CLOUD_BRANCH_ARTIFACT_ID}?from=${NavReferrerSurface.Session}`,
    });

    // Once offered, the link must STAY: the regression this guards is a link that
    // paints, then silently reverts to text when the auth read settles — which
    // unmounts a focused anchor out from under the keyboard.
    const link = branchRowAnchor(BRANCH_NAME) as HTMLElement;
    link.focus();
    expect(document.activeElement).toBe(link);
    // Watch from before the wait. This case used to sit on a fixed
    // `setTimeout(resolve, 0)` — the last real-clock window in this file after
    // ISS-7606 converted the three poll loops, and the banned shape for proving
    // a non-occurrence: it says only that no retraction happened to land inside
    // an arbitrary macrotask turn on that runner. The watcher reads no clock and
    // records every commit, so a retraction that reverted between two reads —
    // the focus-loss regression wearing the clothes of no change at all — is a
    // second entry rather than a sample that was never taken.
    const watcher = watchBranchRow(BRANCH_NAME);
    // Let every render the settled read scheduled reach the DOM. `act`'s async
    // form drains React's work loop until quiescent, which makes the commit a
    // precondition of the assertions below instead of something a sleep hopes
    // for.
    await act(async () => {
      await Promise.resolve();
    });
    expect(await branchRowHref()).toBe(desktopHref);
    expect(document.activeElement).toBe(link);
    expect(watcher.samples()).toEqual([
      { anchor: 1, href: desktopHref, kind: "link" },
    ]);

    expect(matchRoute(desktopHref?.split("?")[0] ?? "")).toEqual({
      branchId: DESKTOP_BRANCH_ID,
      kind: "branch-detail",
      params: { id: DESKTOP_BRANCH_ID },
    });
  });

  it("goes inert on both shells when the session carries no route id", async () => {
    // The load-bearing pole: a shared gate that dropped its `branchArtifactId`
    // term would let the WEB render a link to nowhere while desktop looks fine.
    const web = renderWebShell();
    expect(await branchRowHref()).toBeNull();
    expect(screen.getByText(BRANCH_NAME)).toBeDefined();
    web.unmount();

    renderDesktopShell();
    expect(await branchRowHref()).toBeNull();
    expect(screen.getByText(BRANCH_NAME)).toBeDefined();
  });

  it("never paints the link before the source split is known", async () => {
    // THE REGRESSION THIS EXISTS FOR: both source predicates read `false` from an
    // UNSETTLED auth state, so they agree VACUOUSLY while the auth IPC is in
    // flight. Without the settled-check the row paints as a link in that window
    // and then reverts to text a tick later — unmounting a focused anchor with
    // nothing else on the pane moving.
    //
    // The auth read is held open deliberately: resolved eagerly it settles inside
    // the first `await` any query helper performs, so the pending window would be
    // unobservable and this test would pass with or without the fix.
    installDesktopApi(DESKTOP_BRANCH_ID);
    const auth = installDeferredAuthenticatedOffline();
    const channel = installAuthPushChannel();

    renderDesktopShell();

    expect(await branchRowHref()).toBeNull();

    await auth.settle();

    await waitFor(async () => expect(await branchRowHref()).not.toBeNull());
    const settledHref = await branchRowHref();
    expect(settledHref).toBe(
      `/branches/${encodeURIComponent(DESKTOP_BRANCH_ID)}?from=${NavReferrerSurface.Session}`
    );
    // And it STAYS — across updates of the state the link gate reads, not across
    // an arbitrary stretch of wall clock (ISS-7606). Each emission is a genuine
    // auth-store notification, so the assertion count comes from the events.
    const watcher = watchBranchRow(BRANCH_NAME);
    for (let update = 0; update < RETRACTION_PROBE_UPDATES; update += 1) {
      await channel.emit();
      expect(await branchRowHref()).toBe(settledHref);
    }
    expect(watcher.samples()).toEqual([
      { anchor: 1, href: settledHref, kind: "link" },
    ]);
    expect(screen.getByText(BRANCH_NAME)).toBeDefined();
  });

  it("sees a retraction when one is injected, so the checks above cannot pass empty", async () => {
    // The three "stays put" checks in this file assert a NON-occurrence, and a
    // non-occurrence assertion is only worth its line if the instrument can see
    // the occurrence. So drive a real one: an authenticated reader that goes
    // ONLINE moves the app core Local → Cloud, which rebuilds the stack's
    // QueryClient and drops the payload the link was built from. The link must
    // retract — and `watchBranchRow` must say so. Weaken the watcher and this
    // test fails first.
    installDesktopApi(DESKTOP_BRANCH_ID);
    const auth = installDeferredAuthenticatedOffline();

    renderDesktopShell();
    await auth.settle();
    await waitFor(async () => expect(await branchRowHref()).not.toBeNull());
    const settledHref = await branchRowHref();

    const watcher = watchBranchRow(BRANCH_NAME);
    // The same starting state the checks above hold: one sample, a link.
    expect(watcher.samples()).toEqual([
      { anchor: 1, href: settledHref, kind: "link" },
    ]);

    await auth.goOnline();

    await waitFor(() => {
      const [, ...afterInjection] = watcher.samples();
      expect(afterInjection.some((sample) => sample.kind !== "link")).toBe(
        true
      );
    });
  });

  it("sees an anchor unmounted and restored inside a single commit batch", async () => {
    // Codex review on ISS-7606. Batching means a retraction that reverts before
    // the observer is handed its records leaves the FINAL DOM identical, so an
    // href-only history would call that "never moved" — while the anchor the
    // user had focused was destroyed all the same. The link sample therefore
    // carries the anchor's identity, and this drives that exact case: remove the
    // anchor and rebuild an equivalent one in the SAME synchronous task, so both
    // mutations arrive in one batch. Drop the identity term and this fails.
    installDesktopApi(DESKTOP_BRANCH_ID);
    const auth = installDeferredAuthenticatedOffline();

    renderDesktopShell();
    await auth.settle();
    await waitFor(async () => expect(await branchRowHref()).not.toBeNull());
    const settledHref = await branchRowHref();

    const watcher = watchBranchRow(BRANCH_NAME);
    expect(watcher.samples()).toEqual([
      { anchor: 1, href: settledHref, kind: "link" },
    ]);

    const anchor = branchRowAnchor(BRANCH_NAME) as HTMLElement;
    const host = anchor.parentElement as HTMLElement;
    const rebuilt = anchor.cloneNode(true);
    anchor.remove();
    host.append(rebuilt);

    expect(watcher.samples()).toEqual([
      { anchor: 1, href: settledHref, kind: "link" },
      { anchor: 2, href: settledHref, kind: "link" },
    ]);
  });

  it("does not carry the previous mode's href across a read-source cutover", async () => {
    // Stage review on #4650. The source-split gate compares the two SELECTORS,
    // but what has to agree is who MINTED the id sitting in the query cache right
    // now. Those are the same value only because `useDesktopAppCoreStack` builds
    // a NEW QueryClient on every mode change, dropping the previous mode's cached
    // payload — so a flipped mode renders loading rather than a stale record with
    // the other producer's id. That invariant is implicit and load-bearing:
    // preserve the cache across a flip (a shared client, a hydration path, a
    // scope-keyed single client) and this pane would carry a LOCAL composite id
    // while `/branches/:id` is served by the CLOUD, with both selectors now
    // agreeing that cloud is the source — the exact dead link the gate exists to
    // prevent, and one the gate cannot see.
    installDesktopApi(DESKTOP_BRANCH_ID);
    const auth = installFlippableAuth();

    renderDesktopShellWithModeProbe();
    await waitFor(async () => expect(await branchRowHref()).not.toBeNull());
    const localModeHref = await branchRowHref();
    expect(localModeHref).toBe(
      `/branches/${encodeURIComponent(DESKTOP_BRANCH_ID)}?from=${NavReferrerSurface.Session}`
    );

    // Watch from BEFORE the flip. The old loop started only after the cutover
    // had been proven, so a stale anchor that appeared and vanished inside the
    // sign-in window was invisible to the check written to catch exactly that.
    const watcher = watchBranchRow(BRANCH_NAME);

    await auth.signIn();
    await waitFor(() =>
      expect(screen.getByTestId("app-core-mode").textContent).toBe(
        DesktopAppCoreMode.Cloud
      )
    );

    for (let update = 0; update < RETRACTION_PROBE_UPDATES; update += 1) {
      await auth.emit();
      expect(document.querySelector(`a[href="${localModeHref}"]`)).toBeNull();
    }

    const samples = watcher.samples();
    const isLocalLink = (sample: BranchRowSample) =>
      sample.kind === "link" && sample.href === localModeHref;
    expect(samples[0]).toEqual({
      anchor: 1,
      href: localModeHref,
      kind: "link",
    });
    const departure = samples.findIndex((sample) => !isLocalLink(sample));
    expect(departure).toBeGreaterThan(0);
    expect(samples.slice(departure).filter(isLocalLink)).toEqual([]);
  });

  it("withholds the desktop link when Branches would read a different source", async () => {
    // A local composite id names nothing in the CLOUD branch read, so a link
    // built here would land on "not found".
    //
    // ISS-5714 moved WHERE that split lives, and this case moved with it. Bare
    // authenticated-but-offline is no longer a split: both surfaces follow the
    // one read-source rule and stay local together, and a local id read beside a
    // local Branches source is a live link. The axis that still diverges is
    // IDENTITY COMPLETENESS — see
    // `installCloudSessionRead` — and it is the mirror image of the old case:
    // Sessions is on the cloud and mints a Branch artifact uuid, while
    // `/branches/:id` is still served locally and would find nothing under it.
    //
    // Both halves render the same Branch on the same pane and only the source
    // state differs, so the inert half cannot pass for the unrelated reason that
    // the fixture simply never links. The first half proves it does.
    installDesktopApi(DESKTOP_BRANCH_ID);
    const agreed = renderDesktopShell();
    await waitFor(async () => expect(await branchRowHref()).not.toBeNull());
    agreed.unmount();

    const cloudRead = installCloudSessionRead();
    render(
      withProviders(
        <>
          <AppCoreModeProbe />
          <SessionDetailView backHref="/sessions" sessionId={SESSION_ID} />
        </>
      )
    );
    await waitFor(() =>
      expect(screen.getByTestId("app-core-mode").textContent).toBe(
        DesktopAppCoreMode.Cloud
      )
    );

    // `branchRowHref` THROWS if the Branch row is absent, so this cannot pass
    // on a pane that never rendered.
    await waitFor(async () => expect(await branchRowHref()).toBeNull());
    const watcher = watchBranchRow(BRANCH_NAME);
    for (let update = 0; update < RETRACTION_PROBE_UPDATES; update += 1) {
      await cloudRead.emit();
      expect(await branchRowHref()).toBeNull();
    }
    expect(watcher.samples()).toEqual([{ kind: "text" }]);
    expect(screen.getByText(BRANCH_NAME)).toBeDefined();
  });
});

function renderDesktopShellWithReadSourceFlag(enabled: boolean) {
  return render(
    withProviders(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: enabled
            ? [DESKTOP_SESSION_DETAIL_READ_SOURCE_FEATURE_FLAG_KEY]
            : [],
        })}
      >
        <AppCoreModeProbe />
        <SessionReadSourceTopbarAction sessionId={SESSION_ID} />
        <SessionDetailView backHref="/sessions" sessionId={SESSION_ID} />
      </FeatureFlagAdapterProvider>
    )
  );
}

function renderReadSourceActionAlone() {
  return render(
    withProviders(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [DESKTOP_SESSION_DETAIL_READ_SOURCE_FEATURE_FLAG_KEY],
        })}
      >
        <SessionReadSourceTopbarAction sessionId={SESSION_ID} />
      </FeatureFlagAdapterProvider>
    )
  );
}

describe("ISS-5607: the session-detail read-source badge", () => {
  beforeEach(() => {
    searchParamsMock.mockReset();
    searchParamsMock.mockReturnValue(new URLSearchParams());
    installDesktopApi(DESKTOP_BRANCH_ID);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalOnLine) {
      Object.defineProperty(window.navigator, "onLine", originalOnLine);
    } else {
      Reflect.deleteProperty(window.navigator, "onLine");
    }
  });

  it("names the store the pane read, and stays dark with the flag off", async () => {
    const gated = renderDesktopShellWithReadSourceFlag(true);
    const badge = await screen.findByTestId("read-source-badge");
    expect(badge.getAttribute("data-read-source")).toBe(ReadSource.Local);
    expect(badge.textContent).toBe("Local");
    gated.unmount();

    renderDesktopShellWithReadSourceFlag(false);
    expect(
      await screen.findByRole("tab", {
        name: ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Details],
      })
    ).toBeDefined();
    expect(screen.queryByTestId("read-source-badge")).toBeNull();
  });

  it("claims no source over a session that was never read", async () => {
    Object.assign(window.desktopApi.agentSessionsApi, {
      detail: vi.fn(() => Promise.resolve(null)),
    });

    renderDesktopShellWithReadSourceFlag(true);

    await screen.findByText(SESSION_NOT_FOUND_TEXT);
    expect(screen.queryByTestId("read-source-badge")).toBeNull();
  });

  it("observes the pane's read without issuing one of its own", () => {
    renderReadSourceActionAlone();

    expect(window.desktopApi.agentSessionsApi.detail).not.toHaveBeenCalled();
    expect(screen.queryByTestId("read-source-badge")).toBeNull();
  });
});

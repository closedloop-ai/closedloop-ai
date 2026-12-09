import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthAdapterProvider } from "../../auth/provider";
import { createStaticAuthAdapter } from "../../auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "../../feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../feature-flags/static-feature-flag-adapter";
import { ORG_SCOPED_TABLE_VIEW_STATE_FEATURE_FLAG_KEY } from "../../lib/feature-flags";
import {
  orgScopedViewStateKey,
  userScopedViewStateKey,
} from "../../lib/org-scoped-view-state-key";
import {
  OWN_RECORD_KEY_SUFFIX,
  ownRecordKey,
} from "../remembered-view-record-key";
import { useOwnRecordStore } from "../remembered-view-stores";
import {
  FIXTURE_DEFAULT_WINDOW,
  FIXTURE_VIEW,
} from "../testing/fixture-declaration";
import { storageWriteTarget } from "../testing/remembered-view-contract";
import { useRememberedView } from "../use-remembered-view";

const PERSIST_KEY = "list";
const BASE_KEY = `${FIXTURE_VIEW.keyPrefix}${PERSIST_KEY}`;
const EIGHT_DAYS_MS = 8 * 24 * 60 * 60 * 1000;

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("the own-record store", () => {
  it("AC-10.15: keeps one record beside the scoped base key, written only by setters", () => {
    const setItem = vi.spyOn(storageWriteTarget(), "setItem");
    const { result } = renderView(identity("user_a", "org_a"));
    expect(setItem).not.toHaveBeenCalled();

    act(() => result.current.setLayout("owner"));

    const recordKey = `${BASE_KEY}:u:user_a${OWN_RECORD_KEY_SUFFIX}`;
    expect(setItem.mock.calls.map(([key]) => key)).toEqual([recordKey]);
    expect(JSON.parse(localStorage.getItem(recordKey) ?? "{}")).toEqual({
      folded: {},
      layout: "owner",
    });
  });

  it("R7: a choice made before the identity resolves is shown from the first ready render and stored under it", () => {
    const recordKey = `${BASE_KEY}:u:user_a${OWN_RECORD_KEY_SUFFIX}`;
    localStorage.setItem(recordKey, JSON.stringify({ layout: "repo" }));
    const pending = renderView(
      createStaticAuthAdapter({ isLoaded: false, orgId: null, userId: null })
    );
    act(() => pending.result.current.setLayout("owner"));
    expect(pending.result.current.value.layout).toBe("owner");

    pending.signIn(identity("user_a", "org_a"));

    const ready = pending.renders.filter((render) => render.isReady);
    expect(ready.length).toBeGreaterThan(0);
    expect(ready.map((render) => render.layout)).not.toContain("repo");
    expect(pending.result.current.value.layout).toBe("owner");
    expect(JSON.parse(localStorage.getItem(recordKey) ?? "{}")).toMatchObject({
      layout: "owner",
    });
  });

  it("ISS-13982: keeps a choice storage refused on screen for the visit, until the record moves", () => {
    const recordKey = `${BASE_KEY}:u:user_a${OWN_RECORD_KEY_SUFFIX}`;
    const saved = JSON.stringify({ layout: "repo" });
    localStorage.setItem(recordKey, saved);
    const { result } = renderView(identity("user_a", "org_a"));
    const setItem = vi
      .spyOn(storageWriteTarget(), "setItem")
      .mockImplementation(() => {
        throw new DOMException("quota exceeded", "QuotaExceededError");
      });

    act(() => result.current.setLayout("owner"));
    expect(result.current.value.layout).toBe("owner");
    expect(localStorage.getItem(recordKey)).toBe(saved);

    setItem.mockRestore();
    const sibling = JSON.stringify({ layout: "none" });
    act(() => {
      localStorage.setItem(recordKey, sibling);
      globalThis.dispatchEvent(
        new StorageEvent("storage", { key: recordKey, newValue: sibling })
      );
    });
    expect(result.current.value.layout).toBe("none");
  });

  it("ISS-13982: the next stored write carries a choice storage refused, so neither the screen nor the record loses it", () => {
    const recordKey = `${BASE_KEY}:u:user_a${OWN_RECORD_KEY_SUFFIX}`;
    const { result } = renderView(identity("user_a", "org_a"));
    const setItem = vi
      .spyOn(storageWriteTarget(), "setItem")
      .mockImplementationOnce(() => {
        throw new DOMException("quota exceeded", "QuotaExceededError");
      });

    act(() => result.current.setLayout("owner"));
    expect(localStorage.getItem(recordKey)).toBeNull();

    act(() => result.current.setSize(50));
    expect(setItem).toHaveBeenCalledTimes(2);
    expect(result.current.value.layout).toBe("owner");
    expect(result.current.value.size).toBe(50);
    expect(JSON.parse(localStorage.getItem(recordKey) ?? "{}")).toMatchObject({
      layout: "owner",
      size: 50,
    });
  });

  it("ISS-9726: a choice kept over an empty record never resurfaces over another identity's, or after the record is cleared", () => {
    const view = renderView(identity("user_a", "org_a"));
    const setItem = vi
      .spyOn(storageWriteTarget(), "setItem")
      .mockImplementation(() => {
        throw new DOMException("quota exceeded", "QuotaExceededError");
      });
    act(() => view.result.current.setLayout("owner"));
    expect(view.result.current.value.layout).toBe("owner");

    view.signIn(identity("user_b", "org_a"));
    expect(view.result.current.value.layout).toBe("none");

    setItem.mockRestore();
    act(() => view.result.current.setLayout("owner"));
    const recordKey = `${BASE_KEY}:u:user_b${OWN_RECORD_KEY_SUFFIX}`;
    expect(localStorage.getItem(recordKey)).not.toBeNull();
    act(() => {
      localStorage.removeItem(recordKey);
      globalThis.dispatchEvent(
        new StorageEvent("storage", { key: recordKey, newValue: null })
      );
    });
    expect(view.result.current.value.layout).toBe("none");
  });

  it("AC-10.12: keeps two organizations apart when the org scope is on", () => {
    const first = renderView(identity("user_a", "org_a"), true);
    act(() => first.result.current.setLayout("owner"));
    first.unmount();

    const other = renderView(identity("user_a", "org_b"), true);
    expect(other.result.current.value.layout).toBe("none");
    const back = renderView(identity("user_a", "org_a"), true);
    expect(back.result.current.value.layout).toBe("owner");
    expect(
      localStorage.getItem(
        `${orgScopedViewStateKey(BASE_KEY, "user_a", "org_a")}${OWN_RECORD_KEY_SUFFIX}`
      )
    ).not.toBeNull();
  });

  it("ISS-9726: with the org scope on, no organization adopts the record stored under the user key", () => {
    const unscoped = renderView(identity("user_a", "org_a"));
    act(() => unscoped.result.current.setLayout("owner"));
    unscoped.unmount();

    for (const org of ["org_a", "org_b"]) {
      const { result, unmount } = renderView(identity("user_a", org), true);
      expect(result.current.value.layout).toBe("none");
      unmount();
    }
  });
});

describe("ISS-14571 the own-record store's legacy reads", () => {
  it("AC-10.9: reads a legacy envelope older than seven days, and never rewrites it", () => {
    const legacy = JSON.stringify({
      data: "90d",
      savedAt: Date.now() - EIGHT_DAYS_MS,
    });
    localStorage.setItem(`${BASE_KEY}:window`, legacy);
    const { result } = renderView(identity("user_a", "org_a"));

    expect(result.current.value.window).toBe("90d");

    act(() => result.current.setSize(50));
    expect(localStorage.getItem(`${BASE_KEY}:window`)).toBe(legacy);

    act(() => result.current.setWindow("30d"));
    localStorage.setItem(
      `${BASE_KEY}:window`,
      JSON.stringify({ data: "7d", savedAt: Date.now() })
    );
    const reloaded = renderView(identity("user_a", "org_a"));
    expect(reloaded.result.current.value.window).toBe("30d");
  });

  it("reads a field from the record kept under the older identity key, below the reader's own", () => {
    localStorage.setItem(
      ownRecordKey(BASE_KEY),
      JSON.stringify({ layout: "owner", window: "90d" })
    );
    const first = renderView(identity("user_a", "org_a"));
    act(() => first.result.current.setWindow("30d"));
    first.unmount();

    const { result } = renderView(identity("user_a", "org_a"));
    expect(result.current.value.layout).toBe("owner");
    expect(result.current.value.window).toBe("30d");
    expect(
      JSON.parse(localStorage.getItem(ownRecordKey(BASE_KEY)) ?? "{}")
    ).toEqual({ layout: "owner", window: "90d" });
  });

  it("opens a malformed legacy value on the default and never writes it", () => {
    localStorage.setItem(
      `${BASE_KEY}:window`,
      JSON.stringify({ data: "1y", savedAt: Date.now() })
    );
    localStorage.setItem(
      ownRecordKey(BASE_KEY),
      JSON.stringify({ layout: "owner" })
    );
    const { result } = renderView(identity("user_a", "org_a"));

    expect(result.current.value.window).toBe(FIXTURE_DEFAULT_WINDOW);
    expect(result.current.value.layout).toBe("owner");
    expect(
      localStorage.getItem(
        ownRecordKey(userScopedViewStateKey(BASE_KEY, "user_a"))
      )
    ).toBeNull();
  });

  it("ISS-9726: with the org scope on, reads the organization's own legacy key and nothing under the user or bare key", () => {
    localStorage.setItem(
      `${BASE_KEY}:window`,
      JSON.stringify({ data: "90d", savedAt: Date.now() })
    );
    localStorage.setItem(
      `${orgScopedViewStateKey(BASE_KEY, "user_a", "org_b")}:window`,
      JSON.stringify({ data: "30d", savedAt: Date.now() })
    );

    const orgA = renderView(identity("user_a", "org_a"), true);
    expect(orgA.result.current.value.window).toBe(FIXTURE_DEFAULT_WINDOW);
    orgA.unmount();
    const orgB = renderView(identity("user_a", "org_b"), true);
    expect(orgB.result.current.value.window).toBe("30d");
  });
});

function identity(userId: string, orgId: string) {
  return createStaticAuthAdapter({ orgId, userId });
}

function renderView(
  auth: ReturnType<typeof createStaticAuthAdapter>,
  orgScoped = false
) {
  const flags = createStaticFeatureFlagAdapter({
    enabledFlags: orgScoped
      ? [ORG_SCOPED_TABLE_VIEW_STATE_FEATURE_FLAG_KEY]
      : [],
  });
  const box = { auth };
  const renders: { isReady: boolean; layout: string }[] = [];
  const rendered = renderHook(
    () => {
      const view = useRememberedView(FIXTURE_VIEW, {
        store: useOwnRecordStore(FIXTURE_VIEW, PERSIST_KEY),
      });
      renders.push({ isReady: view.isReady, layout: view.value.layout });
      return view;
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <AuthAdapterProvider adapter={box.auth}>
          <FeatureFlagAdapterProvider adapter={flags}>
            {children}
          </FeatureFlagAdapterProvider>
        </AuthAdapterProvider>
      ),
    }
  );
  const signIn = (next: typeof auth) => {
    box.auth = next;
    rendered.rerender();
  };
  return { ...rendered, renders, signIn };
}

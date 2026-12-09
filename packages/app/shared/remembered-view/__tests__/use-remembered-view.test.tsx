import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { RememberedUniverseStatus } from "../remembered-view-field";
import type { RememberedStored } from "../remembered-view-policy";
import { FIXTURE_VIEW } from "../testing/fixture-declaration";
import {
  useRememberedView,
  useRememberedViewUrlMirror,
} from "../use-remembered-view";

type FixtureFields = (typeof FIXTURE_VIEW)["fields"];

describe("useRememberedView", () => {
  it("AC-10.4: writes nothing for a delivery, and exactly once per gesture", () => {
    const write = vi.fn();
    const { result, rerender } = renderStore("/list", write, {});

    rerender({ stored: { layout: "repo", size: 100 } });
    rerender({ stored: { layout: "status", size: 50 } });

    expect(result.current.view.value.layout).toBe("status");
    expect(write).not.toHaveBeenCalled();

    act(() => {
      expect(result.current.view.setLayout("status")).toBe(false);
    });
    expect(write).not.toHaveBeenCalled();

    act(() => result.current.view.setLayout("owner"));
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith({ folded: {}, layout: "owner" });
  });

  it("Reset view also resets the Options-menu slots the store keeps itself", () => {
    const resetOptionsMenu = vi.fn();
    const { result } = renderHook(() =>
      useRememberedView(FIXTURE_VIEW, {
        store: { isReady: true, resetOptionsMenu, stored: {}, write: vi.fn() },
      })
    );
    act(() => result.current.reset());
    expect(resetOptionsMenu).toHaveBeenCalledTimes(1);
  });

  it("AC-10.2: shows a link without storing it, and the stored view on a bare route", () => {
    const write = vi.fn();
    const linked = renderStore("/list?layout=owner", write, {
      layout: "repo",
    });
    expect(linked.result.current.view.value.layout).toBe("owner");
    expect(write).not.toHaveBeenCalled();

    const bare = renderStore("/list", write, { layout: "repo" });
    expect(bare.result.current.view.value.layout).toBe("repo");
  });

  it("AC-10.11: narrows to a complete universe without writing, and applies as stored while pending", () => {
    const write = vi.fn();
    const tagsOn = (status: RememberedUniverseStatus) =>
      renderHook(() =>
        useRememberedView(FIXTURE_VIEW, {
          store: { isReady: true, stored: { tags: ["a", "gone"] }, write },
          universes: { tags: { members: new Set(["a"]), status } },
        })
      ).result.current.value.tags;

    expect(tagsOn(RememberedUniverseStatus.Complete)).toEqual(["a"]);
    expect(tagsOn(RememberedUniverseStatus.Pending)).toEqual(["a", "gone"]);
    expect(write).not.toHaveBeenCalled();
  });

  it("AC-10.7: writes a restored view into a bare URL through the surface's writer, once", () => {
    const writeList = vi.fn();
    renderStore("/list", vi.fn(), { layout: "repo", size: 50 }, writeList);
    expect(writeList).toHaveBeenCalledTimes(1);
  });

  it("AC-10.7: leaves a linked URL, and a bare one at the defaults, alone", () => {
    const writeList = vi.fn();
    renderStore("/list?layout=owner", vi.fn(), { size: 50 }, writeList);
    renderStore("/list", vi.fn(), {}, writeList);
    expect(writeList).not.toHaveBeenCalled();
  });

  it("keeps holding a link while another tab stores its value, then moves on", () => {
    const held = renderStore(LINK, vi.fn(), { layout: "status" });
    held.rerender({ stored: { layout: "owner" } });
    held.rerender({ stored: { layout: "repo" } });
    expect(held.result.current.view.value.layout).toBe("owner");
  });

  it("reads no link off another route's URL, as a kept-alive panel sees it", () => {
    const hidden = renderStore("/other?layout=owner", vi.fn(), {
      layout: "repo",
    });
    expect(hidden.result.current.view.value.layout).toBe("repo");
  });

  it("holds a released link again when it is opened again", () => {
    const held = renderStore(LINK, vi.fn(), { layout: "repo" });
    act(() => held.result.current.view.setLayout("status"));
    act(() => held.navigation.navigate("/other"));
    act(() => held.navigation.navigate(LINK));
    expect(held.result.current.view.value.layout).toBe("owner");
  });
});

function renderStore(
  path: string,
  write: (patch: RememberedStored<FixtureFields>) => void,
  initial: RememberedStored<FixtureFields>,
  writeList: () => void = () => undefined
) {
  const navigation = createMemoryNavigation({ initialPath: path });
  const rendered = renderHook(
    ({ stored }: { stored: RememberedStored<FixtureFields> }) => {
      const view = useRememberedView(FIXTURE_VIEW, {
        store: { isReady: true, stored, write },
      });
      useRememberedViewUrlMirror(view, writeList);
      return { view };
    },
    {
      initialProps: { stored: initial },
      wrapper: ({ children }: { children: ReactNode }) => (
        <NavigationProvider adapter={navigation.adapter}>
          {children}
        </NavigationProvider>
      ),
    }
  );
  return { ...rendered, navigation };
}

const LINK = "/list?layout=owner";

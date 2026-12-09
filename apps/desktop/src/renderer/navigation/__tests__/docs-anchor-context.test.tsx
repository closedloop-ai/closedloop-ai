import { render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import type { DocsAnchor } from "../docs-anchor";
import {
  DocsAnchorProvider,
  useDocsAnchor,
  useResolvedDocsAnchor,
} from "../docs-anchor-context";
import { NavId } from "../route-table";

function Harness({
  navId,
  anchor,
  onRender,
}: Readonly<{
  navId: NavId;
  anchor: DocsAnchor | null;
  onRender: (resolved: DocsAnchor | null) => void;
}>) {
  useDocsAnchor(navId, anchor);
  const resolved = useResolvedDocsAnchor(navId);
  onRender(resolved);
  return null;
}

describe("DocsAnchorProvider / useDocsAnchor", () => {
  it("publishes a runtime anchor and resolves it for the active nav id", async () => {
    const anchor: DocsAnchor = { page: "desktop-app/overview" };
    const seen: (DocsAnchor | null)[] = [];
    render(
      <DocsAnchorProvider>
        <Harness
          anchor={anchor}
          navId={NavId.Sessions}
          onRender={(r) => seen.push(r)}
        />
      </DocsAnchorProvider>
    );
    await waitFor(() => {
      expect(seen.at(-1)).toEqual(anchor);
    });
  });

  it("settles to a stable resolved anchor without an update loop", async () => {
    const anchor: DocsAnchor = {
      page: "desktop-app/gateway",
      heading: "authentication",
    };
    const seen: (DocsAnchor | null)[] = [];
    render(
      <DocsAnchorProvider>
        <Harness
          anchor={anchor}
          navId={NavId.Settings}
          onRender={(r) => seen.push(r)}
        />
      </DocsAnchorProvider>
    );
    await waitFor(() => {
      expect(seen.at(-1)).toEqual(anchor);
    });
    expect(seen.length).toBeLessThanOrEqual(3);
    const firstResolvedIndex = seen.findIndex((a) => a !== null);
    expect(firstResolvedIndex).toBeGreaterThanOrEqual(0);
    expect(seen.slice(firstResolvedIndex).every((a) => a !== null)).toBe(true);
  });
});

const BRANCHES_ANCHOR: DocsAnchor = { page: "surfaces/branches" };
const SESSIONS_ANCHOR: DocsAnchor = {
  page: "surfaces/sessions",
  heading: "filters",
};

function wrapper({ children }: { children: ReactNode }) {
  return <DocsAnchorProvider>{children}</DocsAnchorProvider>;
}

describe("useResolvedDocsAnchor — static defaults", () => {
  it("falls back to the screen's static default when nothing is published", () => {
    const { result } = renderHook(
      () => useResolvedDocsAnchor(NavId.Diagnostics),
      { wrapper }
    );

    expect(result.current).toEqual({ page: "resources/troubleshooting" });
  });

  it("resolves nothing for a screen with no static anchor", () => {
    const { result } = renderHook(() => useResolvedDocsAnchor(NavId.Branches), {
      wrapper,
    });

    expect(result.current).toBeNull();
  });

  it("resolves nothing when there is no active nav id", () => {
    const { result } = renderHook(() => useResolvedDocsAnchor(null), {
      wrapper,
    });

    expect(result.current).toBeNull();
  });

  it("still resolves the static map outside a provider", () => {
    const { result } = renderHook(() =>
      useResolvedDocsAnchor(NavId.Diagnostics)
    );

    expect(result.current).toEqual({ page: "resources/troubleshooting" });
  });
});

describe("useDocsAnchor — overriding and withdrawing", () => {
  it("overrides the screen's static default while mounted", () => {
    const { result } = renderHook(
      () => {
        useDocsAnchor(NavId.Diagnostics, SESSIONS_ANCHOR);
        return useResolvedDocsAnchor(NavId.Diagnostics);
      },
      { wrapper }
    );

    expect(result.current).toEqual(SESSIONS_ANCHOR);
  });

  it("publishes nothing for a null anchor, leaving the static default in force", () => {
    const { result } = renderHook(
      () => {
        useDocsAnchor(NavId.Diagnostics, null);
        return useResolvedDocsAnchor(NavId.Diagnostics);
      },
      { wrapper }
    );

    expect(result.current).toEqual({ page: "resources/troubleshooting" });
  });

  it("does not leak a hidden keep-alive screen's anchor onto the active screen", () => {
    const { result } = renderHook(
      () => {
        useDocsAnchor(NavId.Sessions, SESSIONS_ANCHOR);
        useDocsAnchor(NavId.Branches, BRANCHES_ANCHOR);
        return useResolvedDocsAnchor(NavId.Sessions);
      },
      { wrapper }
    );

    expect(result.current).toEqual(SESSIONS_ANCHOR);
  });

  it("clears its screen's entry on unmount", () => {
    function Publisher() {
      useDocsAnchor(NavId.Branches, BRANCHES_ANCHOR);
      return null;
    }
    const seen: (DocsAnchor | null)[] = [];
    function Consumer() {
      seen.push(useResolvedDocsAnchor(NavId.Branches));
      return null;
    }
    function Tree({ publishing }: { publishing: boolean }) {
      return (
        <DocsAnchorProvider>
          {publishing ? <Publisher /> : null}
          <Consumer />
        </DocsAnchorProvider>
      );
    }

    const { rerender } = render(<Tree publishing />);
    expect(seen.at(-1)).toEqual(BRANCHES_ANCHOR);

    rerender(<Tree publishing={false} />);

    expect(seen.at(-1)).toBeNull();
  });

  it("republishes when the anchor's heading actually changes", () => {
    const { result, rerender } = renderHook(
      (props: { anchor: DocsAnchor }) => {
        useDocsAnchor(NavId.Branches, props.anchor);
        return useResolvedDocsAnchor(NavId.Branches);
      },
      { wrapper, initialProps: { anchor: BRANCHES_ANCHOR } }
    );
    expect(result.current).toEqual(BRANCHES_ANCHOR);

    rerender({ anchor: { page: "surfaces/branches", heading: "prs" } });

    expect(result.current).toEqual({
      page: "surfaces/branches",
      heading: "prs",
    });
  });

  it("withdraws a published anchor when the screen switches to null", () => {
    const { result, rerender } = renderHook(
      (props: { anchor: DocsAnchor | null }) => {
        useDocsAnchor(NavId.Branches, props.anchor);
        return useResolvedDocsAnchor(NavId.Branches);
      },
      {
        wrapper,
        initialProps: { anchor: BRANCHES_ANCHOR as DocsAnchor | null },
      }
    );
    expect(result.current).toEqual(BRANCHES_ANCHOR);

    rerender({ anchor: null });

    expect(result.current).toBeNull();
  });
});

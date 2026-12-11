import { SessionDetailLoading } from "@repo/app/agents/components/detail/agent-session-detail-states";
import { AgentDetailLoading } from "@repo/app/agents/components/workspace/agent-detail-states";
import { SESSION_DETAIL_LOADING_LABEL } from "@repo/app/agents/lib/session-detail-slots";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  AgentDetailRouteFallback,
  DetailFallbackKind,
  DetailRouteFallback,
} from "../route-fallbacks";

const GEOMETRY_CLASS_PATTERN =
  /^(mx-auto|flex|w-full|max-w-\w+|flex-col|p[xytblr]?-\d+|sm:p-\d+|h-\[[^\]]+\]|min-h-\w+|min-h-0|flex-1|overflow-\w+)$/;
const CLASS_SEPARATOR_PATTERN = /\s+/;

afterEach(cleanup);

describe("detail route fallback geometry (ISS-4838)", () => {
  it("reserves the agent/component detail's centered column, not the full-width session shape", () => {
    const real = render(<AgentDetailLoading />);
    const realGeometry = geometryOf(real.container);
    real.unmount();

    render(<AgentDetailRouteFallback label="Loading component" />);
    const fallbackGeometry = geometryOf(
      screen.getByTestId("detail-route-fallback")
    );

    for (const className of realGeometry) {
      expect(fallbackGeometry).toContain(className);
    }
    expect(fallbackGeometry).toContain("max-w-5xl");
    expect(fallbackGeometry).toContain("h-[70vh]");
    expect(fallbackGeometry).not.toContain("h-[520px]");
  });

  it("reserves the session/branch detail's full-width shape", () => {
    const real = render(<SessionDetailLoading />, { wrapper: WithNavigation });
    const realGeometry = geometryOf(real.container);
    real.unmount();

    render(<DetailRouteFallback kind={DetailFallbackKind.Session} />, {
      wrapper: WithNavigation,
    });
    const fallbackGeometry = geometryOf(
      screen.getByTestId("detail-route-fallback")
    );

    for (const className of realGeometry) {
      expect(fallbackGeometry).toContain(className);
    }
    expect(fallbackGeometry).not.toContain("max-w-5xl");
  });

  it("announces the same accessible name as the session loading state that replaces it", () => {
    const real = render(<SessionDetailLoading />, { wrapper: WithNavigation });
    const viewName = screen.getByRole("status").getAttribute("aria-label");
    real.unmount();

    render(<DetailRouteFallback kind={DetailFallbackKind.Session} />, {
      wrapper: WithNavigation,
    });
    const fallbackName = screen.getByRole("status").getAttribute("aria-label");

    expect(fallbackName).toBe(viewName);
    expect(viewName).toBe(SESSION_DETAIL_LOADING_LABEL);
  });

  it("names what is loading on a polite live region rather than as visible text", () => {
    render(<AgentDetailRouteFallback label="Loading component" />);

    const status = screen.getByRole("status", { name: "Loading component" });
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("");
  });
});

function geometryOf(root: HTMLElement): string[] {
  const classes = new Set<string>();
  const elements = [root, ...Array.from(root.querySelectorAll("*"))];
  for (const element of elements) {
    const classAttribute = element.getAttribute("class") ?? "";
    for (const className of classAttribute.split(CLASS_SEPARATOR_PATTERN)) {
      if (GEOMETRY_CLASS_PATTERN.test(className)) {
        classes.add(className);
      }
    }
  }
  return Array.from(classes);
}

function WithNavigation({ children }: { children: ReactNode }) {
  const navigation = createMemoryNavigation({ initialPath: "/sessions/s-1" });
  return (
    <NavigationProvider adapter={navigation.adapter}>
      {children}
    </NavigationProvider>
  );
}

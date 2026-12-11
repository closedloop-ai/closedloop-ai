import { resolveScrollParent } from "@closedloop-ai/design-system/lib/scroll-parent";
import { afterEach, describe, expect, it } from "vitest";
import { contentViewportClasses } from "../content-viewport-classes";

const LIST_ROUTE = {
  detailSessionId: null,
  detailBranchId: null,
  detailDocumentSlug: null,
  detailProjectId: null,
  agentDetailOpen: false,
} as const;

const DETAIL_ROUTES = [
  { ...LIST_ROUTE, detailSessionId: "session-1" },
  { ...LIST_ROUTE, detailBranchId: "branch-1" },
  { ...LIST_ROUTE, detailDocumentSlug: "PRD-1" },
  { ...LIST_ROUTE, detailProjectId: "project-1" },
  { ...LIST_ROUTE, agentDetailOpen: true },
] as const;

const OVERFLOW_UTILITY_DECLARATIONS: Readonly<Record<string, string>> = {
  "overflow-auto": "auto",
  "overflow-hidden": "hidden",
  "overflow-scroll": "scroll",
  "overflow-y-auto": "auto",
  "overflow-y-hidden": "hidden",
  "overflow-y-scroll": "scroll",
};
const WHITESPACE_PATTERN = /\s+/;

afterEach(() => {
  document.body.replaceChildren();
});

describe("desktop content viewport — list vs detail scroll ownership", () => {
  it("scrolls on a list route", () => {
    const { child, viewport } = mountViewport(
      contentViewportClasses(LIST_ROUTE)
    );
    expect(resolveScrollParent(child)).toBe(viewport);
  });

  it.each(DETAIL_ROUTES)(
    "does not scroll while a detail owns the route (%o)",
    (route) => {
      const { child } = mountViewport(contentViewportClasses(route));
      expect(resolveScrollParent(child)).toBeNull();
    }
  );
});

function mountViewport(className: string): {
  child: HTMLElement;
  viewport: HTMLElement;
} {
  const viewport = document.createElement("div");
  viewport.style.overflowY = resolveOverflowY(className);
  const child = document.createElement("div");
  viewport.append(child);
  document.body.append(viewport);
  return { child, viewport };
}

function resolveOverflowY(className: string): string {
  const declarations = className
    .split(WHITESPACE_PATTERN)
    .filter((token) => token in OVERFLOW_UTILITY_DECLARATIONS)
    .map((token) => OVERFLOW_UTILITY_DECLARATIONS[token]);
  if (declarations.length !== 1) {
    throw new Error(
      `expected exactly one overflow utility in "${className}", found ${declarations.length}`
    );
  }
  return declarations[0] ?? "";
}

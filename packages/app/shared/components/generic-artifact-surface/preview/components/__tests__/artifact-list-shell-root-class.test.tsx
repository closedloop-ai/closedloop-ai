import {
  GridTableListSurface,
  GridTableListSurfaceRootChrome,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { artifactListRootClass } from "../artifact-list-shell-content";

describe("artifact list shell root classes on the shared frame", () => {
  it.each([
    [
      "a full page with the mobile bottom navigation",
      artifactListRootClass(true, true),
      "flex min-h-0 flex-1 flex-col overflow-hidden max-md:pb-14",
    ],
    [
      "a full page without the mobile bottom navigation",
      artifactListRootClass(true, false),
      "flex min-h-0 flex-1 flex-col overflow-hidden",
    ],
    [
      "a list embedded in another page",
      artifactListRootClass(false, true),
      "flex min-h-0 flex-1 flex-col overflow-visible",
    ],
  ])("gives %s main's root class string", (_name, className, expected) => {
    const { container } = render(
      <GridTableListSurface
        className={className}
        rootChrome={GridTableListSurfaceRootChrome.Plain}
        table={<div />}
        toolbar={<div />}
      />
    );

    expect(container.firstElementChild?.getAttribute("class")).toBe(expected);
    expect(container.firstElementChild?.hasAttribute("tabindex")).toBe(false);
  });
});

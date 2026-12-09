// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, test } from "vitest";

const { GitHubLogo } = await import("@/components/github-logo");

describe("the marketing site's GitHub mark, once mounted", () => {
  test("renders the filled Invertocat and keeps the caller's size", () => {
    const { container } = render(<GitHubLogo className="size-4" />);
    const svg = container.querySelector("svg");

    expect(svg?.getAttribute("fill")).toBe("currentColor");
    expect(svg?.querySelectorAll("path")).toHaveLength(1);
    expect(svg?.getAttribute("class")).toContain("size-4");
  });
});

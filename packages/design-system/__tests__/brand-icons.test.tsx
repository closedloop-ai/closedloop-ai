// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GitHubMark } from "../components/ui/brand-icons";

describe("GitHubMark", () => {
  it("is the filled Invertocat, not a stroked outline", () => {
    const { container } = render(<GitHubMark />);
    const svg = container.querySelector("svg");

    expect(svg?.getAttribute("fill")).toBe("currentColor");
    expect(svg?.getAttribute("stroke")).toBeNull();
    expect(svg?.querySelectorAll("path")).toHaveLength(1);
  });

  it("lets a caller size it and label it", () => {
    const { container } = render(
      <GitHubMark aria-hidden={false} aria-label="GitHub" className="size-6" />
    );
    const svg = container.querySelector("svg");

    expect(svg?.getAttribute("class")).toContain("size-6");
    expect(svg?.getAttribute("aria-label")).toBe("GitHub");
    expect(svg?.getAttribute("aria-hidden")).toBe("false");
  });
});

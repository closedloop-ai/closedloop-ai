import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

const { GitHubLogo } = await import("@/components/github-logo");
const { getSiteLinks } = await import("@/lib/site");

const OUTLINE_MARKERS = [/lucide-github/, /fill="none"/];

describe("the marketing site's GitHub mark", () => {
  test("the site-links record carries the gated logo", () => {
    const githubLink = getSiteLinks("en").find(
      (link) => link.text === "GitHub"
    );

    expect(githubLink).toBeDefined();
    expect((githubLink?.icon as ReactElement | undefined)?.type).toBe(
      GitHubLogo
    );
  });

  test("a server render emits the filled mark", () => {
    const html = renderToStaticMarkup(<GitHubLogo className="size-4" />);

    for (const marker of OUTLINE_MARKERS) {
      expect(html).not.toMatch(marker);
    }
    expect(html).toContain("size-4");
  });
});

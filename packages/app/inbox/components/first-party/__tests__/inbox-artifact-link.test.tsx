// @vitest-environment jsdom
import { ArtifactType } from "@repo/api/src/types/artifact";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NavReferrerSurface } from "../../../../shared/lib/nav-referrer";
import { InboxArtifactLink } from "../inbox-artifact-link";

vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => `/acme${path}`,
}));
vi.mock("@repo/navigation/link", () => ({
  Link: ({
    href,
    className,
    children,
  }: {
    href: string;
    className?: string;
    children: React.ReactNode;
  }) => (
    <a className={className} href={href}>
      {children}
    </a>
  ),
}));
vi.mock("../../../../documents/hooks/use-documents", () => ({
  useDocument: () => ({ data: undefined }),
}));

function hrefOf(referrer: NavReferrerSurface | null) {
  render(
    <InboxArtifactLink id="b1" referrer={referrer} type={ArtifactType.Branch}>
      BR-1 · Title
    </InboxArtifactLink>
  );
  return screen
    .getByRole("link", { name: "BR-1 · Title" })
    .getAttribute("href");
}

describe("InboxArtifactLink", () => {
  it("names the surface Back should return to when given one", () => {
    expect(hrefOf(NavReferrerSurface.Inbox)).toBe(
      "/acme/branches/b1?from=inbox"
    );
  });

  it("adds no referrer when none is given, keeping the artifact's own back target", () => {
    expect(hrefOf(null)).toBe("/acme/branches/b1");
  });

  it("shows the name unlinked for an artifact with no screen of its own", () => {
    render(
      <InboxArtifactLink id="d1" referrer={null} type={ArtifactType.Deployment}>
        DEP-1 · Title
      </InboxArtifactLink>
    );

    expect(screen.getByText("DEP-1 · Title")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("styles only a real link as pressable", () => {
    render(
      <InboxArtifactLink
        className="base"
        id="b1"
        linkClassName="pressable"
        referrer={null}
        type={ArtifactType.Branch}
      >
        linked
      </InboxArtifactLink>
    );
    render(
      <InboxArtifactLink
        className="base"
        id="d1"
        linkClassName="pressable"
        referrer={null}
        type={ArtifactType.Deployment}
      >
        plain
      </InboxArtifactLink>
    );

    expect(screen.getByText("linked").className).toBe("base pressable");
    expect(screen.getByText("plain").className).toBe("base");
  });
});

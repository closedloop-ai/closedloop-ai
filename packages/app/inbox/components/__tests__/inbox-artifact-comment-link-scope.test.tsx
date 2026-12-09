import { ArtifactType } from "@repo/api/src/types/artifact";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { useCommentLinkPath } from "../../../shared/components/comments/comment-link-path";
import { InboxArtifactCommentLinkScope } from "../inbox-artifact-comment-link-scope";

const route = vi.hoisted(() => ({ value: null as string | null }));

vi.mock("../../hooks/use-inbox-artifact-route", () => ({
  useInboxArtifactRoute: () => route.value,
}));

const TARGET = { id: "doc-1", title: "Spec", type: ArtifactType.Document };
const NAVIGATION = createMemoryNavigation({
  initialPath: "/acme/inbox",
  orgSlug: "acme",
});

describe("InboxArtifactCommentLinkScope (ISS-15115)", () => {
  it("keeps the side view mounted while the document's route resolves", () => {
    const mounts = vi.fn();
    const seen: (string | null)[] = [];
    function SideView() {
      seen.push(useCommentLinkPath());
      useEffect(() => mounts(), []);
      return null;
    }
    route.value = null;
    const view = render(
      <NavigationProvider adapter={NAVIGATION.adapter}>
        <InboxArtifactCommentLinkScope
          artifactId={TARGET.id}
          artifactType={TARGET.type}
        >
          <SideView />
        </InboxArtifactCommentLinkScope>
      </NavigationProvider>
    );

    route.value = "/documents/PRD-7";
    view.rerender(
      <NavigationProvider adapter={NAVIGATION.adapter}>
        <InboxArtifactCommentLinkScope
          artifactId={TARGET.id}
          artifactType={TARGET.type}
        >
          <SideView />
        </InboxArtifactCommentLinkScope>
      </NavigationProvider>
    );

    expect(mounts).toHaveBeenCalledTimes(1);
    expect(seen.at(-1)).toBe("/acme/documents/PRD-7");
  });
});

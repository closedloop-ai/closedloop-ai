import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useCommentLinkRailReveal } from "../use-document-comments-rail";

type RevealProps = {
  activeTab: ArtifactDetailTab;
  commentThreadId: string | undefined;
  reveal: (() => void) | null;
};

function renderReveal(initialProps: RevealProps) {
  return renderHook((props: RevealProps) => useCommentLinkRailReveal(props), {
    initialProps,
  });
}

describe("useCommentLinkRailReveal", () => {
  it("reveals the rail once per new thread id", () => {
    const reveal = vi.fn();
    const { rerender } = renderReveal({
      activeTab: ArtifactDetailTab.Artifact,
      commentThreadId: "th_1",
      reveal,
    });
    rerender({
      activeTab: ArtifactDetailTab.Artifact,
      commentThreadId: "th_1",
      reveal,
    });
    expect(reveal).toHaveBeenCalledTimes(1);

    rerender({
      activeTab: ArtifactDetailTab.Artifact,
      commentThreadId: "th_2",
      reveal,
    });
    expect(reveal).toHaveBeenCalledTimes(2);
  });

  it("reveals the same thread again after the Activity tab resets the latch", () => {
    const reveal = vi.fn();
    const { rerender } = renderReveal({
      activeTab: ArtifactDetailTab.Artifact,
      commentThreadId: "th_1",
      reveal,
    });
    rerender({
      activeTab: ArtifactDetailTab.Activity,
      commentThreadId: "th_1",
      reveal: null,
    });
    rerender({
      activeTab: ArtifactDetailTab.Artifact,
      commentThreadId: "th_1",
      reveal,
    });
    expect(reveal).toHaveBeenCalledTimes(2);
  });

  it("does not re-reveal on a tab change other than Activity", () => {
    const reveal = vi.fn();
    const { rerender } = renderReveal({
      activeTab: ArtifactDetailTab.Artifact,
      commentThreadId: "th_1",
      reveal,
    });
    rerender({
      activeTab: ArtifactDetailTab.Sessions,
      commentThreadId: "th_1",
      reveal,
    });
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("reveals nothing without a thread id", () => {
    const reveal = vi.fn();
    renderReveal({
      activeTab: ArtifactDetailTab.Artifact,
      commentThreadId: undefined,
      reveal,
    });
    expect(reveal).not.toHaveBeenCalled();
  });

  it("keeps the link for the next tab with a rail when this tab has none", () => {
    const reveal = vi.fn();
    const { rerender } = renderReveal({
      activeTab: ArtifactDetailTab.Details,
      commentThreadId: "th_1",
      reveal: null,
    });
    rerender({
      activeTab: ArtifactDetailTab.Artifact,
      commentThreadId: "th_1",
      reveal,
    });
    expect(reveal).toHaveBeenCalledTimes(1);
  });
});

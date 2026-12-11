import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { ArtifactDetailTab } from "../../../lib/artifact-detail-tab";
import {
  ARTIFACT_COMMENT_PARAM,
  ARTIFACT_COMMENT_REPLY_PARAM,
  DEFAULT_TAB_PARAM,
} from "../../../lib/detail-route-params";
import { CommentLinkPathProvider } from "../comment-link-path";
import { useCommentLinkProps } from "../use-comment-link-props";

const ORG = "acme";

describe("useCommentLinkProps (ISS-15115)", () => {
  it("links a comment on the page the reader is on, keeping its params", () => {
    const { result } = renderLinkProps(`/${ORG}/branches/b-1?version=3`);

    const url = new URL(
      result.current.commentHref("thread-1", "reply-1"),
      "https://app.example.test"
    );

    expect(url.pathname).toBe(`/${ORG}/branches/b-1`);
    expect(url.searchParams.get("version")).toBe("3");
    expect(url.searchParams.get(ARTIFACT_COMMENT_PARAM)).toBe("thread-1");
    expect(url.searchParams.get(ARTIFACT_COMMENT_REPLY_PARAM)).toBe("reply-1");
  });

  it("links a comment shown inside another page to its artifact's own route", () => {
    const { result } = renderLinkProps(
      `/${ORG}/inbox?${ARTIFACT_COMMENT_PARAM}=inbox-thread&filter=unread`,
      `/${ORG}/branches/b-1`
    );

    const url = new URL(
      result.current.commentHref("thread-1"),
      "https://app.example.test"
    );

    expect(url.pathname).toBe(`/${ORG}/branches/b-1`);
    expect([...url.searchParams.keys()].sort()).toEqual(
      [ARTIFACT_COMMENT_PARAM, DEFAULT_TAB_PARAM].sort()
    );
    expect(url.searchParams.get(ARTIFACT_COMMENT_PARAM)).toBe("thread-1");
    expect(url.searchParams.get(DEFAULT_TAB_PARAM)).toBe(
      ArtifactDetailTab.Artifact
    );
  });

  it("reads the addressed reply from the reader's URL", () => {
    const { result } = renderLinkProps(
      `/${ORG}/branches/b-1?${ARTIFACT_COMMENT_PARAM}=thread-1&${ARTIFACT_COMMENT_REPLY_PARAM}=reply-1`
    );

    expect(result.current.addressedReplyId).toBe("reply-1");
  });
});

function renderLinkProps(initialPath: string, artifactPath?: string) {
  const navigation = createMemoryNavigation({ initialPath, orgSlug: ORG });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <NavigationProvider adapter={navigation.adapter}>
      {artifactPath ? (
        <CommentLinkPathProvider path={artifactPath}>
          {children}
        </CommentLinkPathProvider>
      ) : (
        children
      )}
    </NavigationProvider>
  );
  return renderHook(() => useCommentLinkProps(ArtifactDetailTab.Artifact), {
    wrapper,
  });
}

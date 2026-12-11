import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import {
  ARTIFACT_COMMENT_PARAM,
  ARTIFACT_COMMENT_REPLY_PARAM,
  DEFAULT_TAB_PARAM,
} from "@repo/app/shared/lib/detail-route-params";
import type { ReadonlySearchParams } from "@repo/navigation/navigation-adapter";
import { describe, expect, it } from "vitest";
import {
  readArtifactCommentReplyId,
  readArtifactCommentThreadId,
  rootArtifactCommentHref,
  withArtifactCommentParam,
} from "../artifact-comment-href";

const params = (query: string): ReadonlySearchParams =>
  new URLSearchParams(query) as unknown as ReadonlySearchParams;

const THREAD_ID = "00000000-0000-7000-8000-0000000000aa";

describe("readArtifactCommentThreadId", () => {
  it("reads the addressed thread id", () => {
    expect(
      readArtifactCommentThreadId(
        params(`${ARTIFACT_COMMENT_PARAM}=${THREAD_ID}`)
      )
    ).toBe(THREAD_ID);
  });

  it("trims surrounding whitespace", () => {
    expect(
      readArtifactCommentThreadId(params(`${ARTIFACT_COMMENT_PARAM}=  x  `))
    ).toBe("x");
  });

  it.each([
    ["no param", ""],
    ["an empty value", `${ARTIFACT_COMMENT_PARAM}=`],
    ["whitespace only", `${ARTIFACT_COMMENT_PARAM}=%20%20`],
  ])("names no thread for %s", (_label, query) => {
    expect(readArtifactCommentThreadId(params(query))).toBeNull();
  });

  it("drops a value too long to be an identifier", () => {
    const tooLong = "a".repeat(513);
    expect(
      readArtifactCommentThreadId(
        params(`${ARTIFACT_COMMENT_PARAM}=${tooLong}`)
      )
    ).toBeNull();
    expect(
      readArtifactCommentThreadId(
        params(`${ARTIFACT_COMMENT_PARAM}=${"a".repeat(512)}`)
      )
    ).toBe("a".repeat(512));
  });
});

describe("withArtifactCommentParam", () => {
  it("selects the rail's tab when the surface names one", () => {
    const href = withArtifactCommentParam({
      path: "/org/sessions/s-1",
      railTab: ArtifactDetailTab.Sessions,
      searchParams: params(""),
      threadId: THREAD_ID,
    });

    const url = new URL(href, "https://app.example.test");
    expect(url.pathname).toBe("/org/sessions/s-1");
    expect(url.searchParams.get(DEFAULT_TAB_PARAM)).toBe(
      ArtifactDetailTab.Sessions
    );
    expect(url.searchParams.get(ARTIFACT_COMMENT_PARAM)).toBe(THREAD_ID);
  });

  it("replaces the reader's tab with the rail's", () => {
    const href = withArtifactCommentParam({
      path: "/org/branches/b-1",
      railTab: ArtifactDetailTab.Artifact,
      searchParams: params(`${DEFAULT_TAB_PARAM}=activity`),
      threadId: THREAD_ID,
    });

    const url = new URL(href, "https://app.example.test");
    expect(url.searchParams.get(DEFAULT_TAB_PARAM)).toBe(
      ArtifactDetailTab.Artifact
    );
    expect(url.searchParams.get(ARTIFACT_COMMENT_PARAM)).toBe(THREAD_ID);
  });

  it("keeps the reader's other addressing and replaces a stale comment", () => {
    const href = withArtifactCommentParam({
      path: "/org/branches/b-1",
      railTab: ArtifactDetailTab.Artifact,
      searchParams: params(`${ARTIFACT_COMMENT_PARAM}=old&file=t.jsonl`),
      threadId: THREAD_ID,
    });

    const url = new URL(href, "https://app.example.test");
    expect(url.searchParams.get("file")).toBe("t.jsonl");
    expect(url.searchParams.getAll(ARTIFACT_COMMENT_PARAM)).toEqual([
      THREAD_ID,
    ]);
  });
});

describe("a reply's comment link (ISS-15115)", () => {
  const REPLY_ID = "00000000-0000-7000-8000-0000000000bb";

  it("names the reply beside its thread, and reads it back", () => {
    const href = withArtifactCommentParam({
      path: "/org/documents/PRD-1",
      railTab: ArtifactDetailTab.Artifact,
      replyId: REPLY_ID,
      searchParams: params(""),
      threadId: THREAD_ID,
    });

    const url = new URL(href, "https://app.example.test");
    expect(readArtifactCommentThreadId(url.searchParams)).toBe(THREAD_ID);
    expect(readArtifactCommentReplyId(url.searchParams)).toBe(REPLY_ID);
  });

  it("drops the reader's reply when it links a whole thread", () => {
    const href = withArtifactCommentParam({
      path: "/org/documents/PRD-1",
      railTab: ArtifactDetailTab.Artifact,
      searchParams: params(
        `${ARTIFACT_COMMENT_PARAM}=other&${ARTIFACT_COMMENT_REPLY_PARAM}=${REPLY_ID}`
      ),
      threadId: THREAD_ID,
    });

    const url = new URL(href, "https://app.example.test");
    expect(url.searchParams.get(ARTIFACT_COMMENT_PARAM)).toBe(THREAD_ID);
    expect(url.searchParams.has(ARTIFACT_COMMENT_REPLY_PARAM)).toBe(false);
  });

  it("names no reply on a thread-only link", () => {
    expect(
      readArtifactCommentReplyId(
        params(`${ARTIFACT_COMMENT_PARAM}=${THREAD_ID}`)
      )
    ).toBeNull();
  });
});

describe("rootArtifactCommentHref (ISS-15115)", () => {
  it("moves a comment link onto the artifact's route, keeping only the link's own params", () => {
    const href = `/acme/inbox?filter=unread&${DEFAULT_TAB_PARAM}=${ArtifactDetailTab.Sessions}&${ARTIFACT_COMMENT_PARAM}=thread-1&${ARTIFACT_COMMENT_REPLY_PARAM}=reply-1`;

    const url = new URL(
      rootArtifactCommentHref(href, "/acme/documents/PRD-7"),
      "https://app.example.test"
    );

    expect(url.pathname).toBe("/acme/documents/PRD-7");
    expect([...url.searchParams.keys()].sort()).toEqual(
      [
        ARTIFACT_COMMENT_PARAM,
        ARTIFACT_COMMENT_REPLY_PARAM,
        DEFAULT_TAB_PARAM,
      ].sort()
    );
    expect(url.searchParams.get(ARTIFACT_COMMENT_REPLY_PARAM)).toBe("reply-1");
  });

  it("roots a link that carries no comment at the artifact itself", () => {
    expect(
      rootArtifactCommentHref(
        "/acme/inbox?filter=unread",
        "/acme/documents/PRD-7"
      )
    ).toBe("/acme/documents/PRD-7");
  });
});

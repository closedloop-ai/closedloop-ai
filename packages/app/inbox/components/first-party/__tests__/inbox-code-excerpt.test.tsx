// @vitest-environment jsdom
import { ThreadSource } from "@repo/api/src/types/comment";
import { CodeCommentSide } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentCodeExcerptStatus } from "@repo/api/src/types/comment-code-excerpt";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InboxCodeExcerpt } from "../inbox-code-excerpt";

const mocks = vi.hoisted(() => ({
  data: undefined as unknown,
  enabled: [] as boolean[],
}));

vi.mock("../../../hooks/use-comment-code-excerpt", () => ({
  useCommentCodeExcerpt: (_id: string, enabled: boolean) => {
    mocks.enabled.push(enabled);
    return { data: mocks.data };
  },
}));

afterEach(() => {
  cleanup();
  mocks.data = undefined;
  mocks.enabled = [];
});

function thread(over: Record<string, unknown> = {}): CommentThreadDto {
  return {
    id: "t1",
    source: ThreadSource.Github,
    anchor: {
      kind: CommentAnchorKind.Code,
      repository: "acme/web",
      commitSha: "abc",
      path: "src/a.ts",
      side: CodeCommentSide.Right,
      startLine: 10,
      endLine: 11,
    },
    provider: { linkOut: "https://github.com/acme/web/pull/1#r1" },
    ...over,
  } as unknown as CommentThreadDto;
}

describe("InboxCodeExcerpt", () => {
  it("shows the file and lines, the excerpt with the commented lines marked, and the link to GitHub", () => {
    mocks.data = {
      status: CommentCodeExcerptStatus.Found,
      repository: "acme/web",
      path: "src/a.ts",
      commitSha: "abc",
      startLine: 10,
      endLine: 11,
      lines: [
        { number: 9, text: "before", commented: false },
        { number: 10, text: "const a = 1;", commented: true },
        { number: 11, text: "const b = 2;", commented: true },
      ],
    };
    render(<InboxCodeExcerpt thread={thread()} />);

    expect(screen.getByText("src/a.ts:10-11")).toBeTruthy();
    expect(screen.getByText("const a = 1;")).toBeTruthy();
    const commented = document.querySelectorAll('[data-commented="true"]');
    expect(commented).toHaveLength(2);
    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "https://github.com/acme/web/pull/1#r1"
    );
  });

  it("shows the location and link alone when the lines are unavailable", () => {
    mocks.data = { status: CommentCodeExcerptStatus.Unavailable };
    render(<InboxCodeExcerpt thread={thread()} />);

    expect(screen.getByText("src/a.ts:10-11")).toBeTruthy();
    expect(screen.getByRole("link")).toBeTruthy();
    expect(document.querySelector("pre")).toBeNull();
  });

  it("reads nothing, and shows nothing, for a thread that is not a GitHub one on code", () => {
    render(
      <InboxCodeExcerpt
        thread={thread({ source: ThreadSource.Native, anchor: null })}
      />
    );

    expect(screen.queryByTestId("inbox-code-excerpt")).toBeNull();
    expect(mocks.enabled).toEqual([false]);
  });
});

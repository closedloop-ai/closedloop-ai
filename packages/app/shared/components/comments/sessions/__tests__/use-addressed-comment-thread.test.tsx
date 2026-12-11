import {
  githubThread,
  makeThread,
  traceAnchor,
} from "@repo/app/shared/components/comments/comments-pane.fixtures";
import type { CommentsPaneBranchScope } from "@repo/app/shared/components/comments/comments-pane-model";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useAddressedCommentThread } from "../use-addressed-comment-thread";

const REPO = "closedloop-ai/closedloop-ai";
const SELECTED_KEY = `${REPO}#1`;

const DETAILS: CommentsPaneBranchScope = {
  renderedSessionIds: [],
  selectedPullRequestKey: SELECTED_KEY,
  tab: "details",
};

const NATIVE = makeThread({ id: "native-1" });
const ON_SELECTED = githubThread("gh-selected", {
  provider: { pullRequestNumber: 1, repositoryFullName: REPO },
});
const ON_OTHER = githubThread("gh-other", {
  provider: { pullRequestNumber: 2, repositoryFullName: REPO },
});
const OTHER_NO_REPO = githubThread("gh-no-repo", {
  provider: { pullRequestNumber: 2 },
});
const OTHER_NO_NUMBER = githubThread("gh-no-number", {
  provider: { repositoryFullName: "other/repo" },
});

type Input = Parameters<typeof useAddressedCommentThread>[0];

function setup(overrides: Partial<Input> = {}) {
  const callbacks = {
    onReveal: vi.fn(),
    onSelect: vi.fn(),
    onSelectPullRequest: vi.fn(),
  };
  const initial: Input = {
    addressedThreadId: NATIVE.id,
    branchScope: DETAILS,
    loading: false,
    open: false,
    scoped: true,
    threads: [NATIVE, ON_SELECTED, ON_OTHER, OTHER_NO_REPO, OTHER_NO_NUMBER],
    ...callbacks,
    ...overrides,
  };
  const hook = renderHook((props: Input) => useAddressedCommentThread(props), {
    initialProps: initial,
  });
  return { ...callbacks, hook, initial };
}

describe("useAddressedCommentThread", () => {
  it("reveals a closed pane and selects an in-scope thread", () => {
    const { onReveal, onSelect, onSelectPullRequest } = setup();
    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(NATIVE.id);
    expect(onSelectPullRequest).not.toHaveBeenCalled();
  });

  it("selects an in-scope thread only once the read stops loading, when its card renders", () => {
    const { hook, initial, onReveal, onSelect } = setup({ loading: true });
    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();

    hook.rerender({ ...initial, loading: false });
    expect(onSelect).toHaveBeenCalledWith(NATIVE.id);
  });

  it("does not reveal an already open pane but still selects", () => {
    const { onReveal, onSelect } = setup({ open: true });
    expect(onReveal).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledWith(NATIVE.id);
  });

  it.each([
    { name: "unscoped tab", overrides: { scoped: false } },
    { name: "null address", overrides: { addressedThreadId: null } },
    { name: "undefined address", overrides: { addressedThreadId: undefined } },
  ])("does nothing for $name", ({ overrides }) => {
    const { onReveal, onSelect, onSelectPullRequest } = setup(overrides);
    expect(onReveal).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(onSelectPullRequest).not.toHaveBeenCalled();
  });

  it("reveals on the address alone when the thread is not listed yet, without selecting", () => {
    const { onReveal, onSelect } = setup({
      addressedThreadId: "missing",
      threads: [],
    });
    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("switches to a GitHub thread's own pull request once, and selects it after it is in scope", () => {
    const { hook, initial, onSelect, onSelectPullRequest } = setup({
      addressedThreadId: ON_OTHER.id,
    });
    expect(onSelectPullRequest).toHaveBeenCalledWith({
      pullRequestNumber: 2,
      repositoryFullName: REPO,
    });
    expect(onSelect).not.toHaveBeenCalled();
    hook.rerender({ ...initial, addressedThreadId: ON_OTHER.id, open: true });
    expect(onSelectPullRequest).toHaveBeenCalledTimes(1);
    hook.rerender({
      ...initial,
      addressedThreadId: ON_OTHER.id,
      branchScope: { ...DETAILS, selectedPullRequestKey: `${REPO}#2` },
      open: true,
    });
    expect(onSelect).toHaveBeenCalledWith(ON_OTHER.id);
    expect(onSelectPullRequest).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      name: "no selected pull request yet",
      scope: { ...DETAILS, selectedPullRequestKey: null },
      thread: ON_OTHER,
    },
    {
      name: "the sessions tab",
      scope: { ...DETAILS, tab: "sessions" as const },
      thread: ON_OTHER,
    },
    {
      name: "a thread without a repository",
      scope: DETAILS,
      thread: OTHER_NO_REPO,
    },
    {
      name: "a thread without a number",
      scope: DETAILS,
      thread: OTHER_NO_NUMBER,
    },
  ])("does not switch pull request for $name", ({ scope, thread }) => {
    const { onSelect, onSelectPullRequest } = setup({
      addressedThreadId: thread.id,
      branchScope: scope,
    });
    expect(onSelectPullRequest).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("does not switch or select a non-GitHub thread hidden by the sessions scope", () => {
    const hidden = makeThread({
      anchor: traceAnchor("text", { sessionId: "ses-hidden" }),
      id: "native-hidden",
    });
    const { onSelect, onSelectPullRequest } = setup({
      addressedThreadId: hidden.id,
      branchScope: {
        renderedSessionIds: ["ses-shown"],
        selectedPullRequestKey: SELECTED_KEY,
        tab: "sessions",
      },
      threads: [hidden],
    });
    expect(onSelectPullRequest).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("does not reveal twice for one address, and reveals again after the address clears", () => {
    const { hook, initial, onReveal } = setup();
    hook.rerender({ ...initial });
    expect(onReveal).toHaveBeenCalledTimes(1);
    hook.rerender({ ...initial, addressedThreadId: null });
    hook.rerender({ ...initial });
    expect(onReveal).toHaveBeenCalledTimes(2);
  });

  it("switches pull request again for the same address after it clears", () => {
    const { hook, initial, onSelectPullRequest } = setup({
      addressedThreadId: ON_OTHER.id,
    });
    hook.rerender({ ...initial, addressedThreadId: null });
    hook.rerender({ ...initial, addressedThreadId: ON_OTHER.id });
    expect(onSelectPullRequest).toHaveBeenCalledTimes(2);
  });

  it("tolerates a missing pull request selector", () => {
    const { onReveal } = setup({
      addressedThreadId: ON_OTHER.id,
      onSelectPullRequest: undefined,
    });
    expect(onReveal).toHaveBeenCalledTimes(1);
  });
});

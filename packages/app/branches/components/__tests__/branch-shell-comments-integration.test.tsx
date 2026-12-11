import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { selectRenderedText } from "../../../shared/components/session-trace/__tests__/trace-test-helpers";
import { BranchShellView } from "../branch-shell-view";
import { baseProps, makeSession } from "./branch-detail-page.fixtures";
import {
  commentsApi,
  makeDetail,
  renderBranchShell,
  resetBranchShellTestState,
  traceFixtureByBranch,
} from "./branch-shell-integration-test-helpers";

const SESSIONS_TIMELINE_TAB_RE = /^sessions$/i;
const REPLY_BUTTON_NAME_RE = /reply to comment/i;

beforeEach(resetBranchShellTestState);
afterEach(() => {
  globalThis.localStorage.clear();
  globalThis.getSelection()?.removeAllRanges();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Branch shell unified comment integration (ISS-10799)", () => {
  it("stores selected-passage branch trace comments through the unified HTTP adapter", async () => {
    const user = userEvent.setup();
    const detail = makeDetail({
      mergedTrace: [
        {
          type: "say",
          sessionId: "s1",
          t: "2026-06-17T10:05:00.000Z",
          tMs: 0,
          cumCostUsd: null,
          actorName: "alice",
          text: "Branch trace quote target",
        },
      ],
    });
    const { container } = renderBranchShell(
      <BranchShellView {...baseProps({ detail })} />
    );
    traceFixtureByBranch.set(detail.id, detail.mergedTrace);

    await user.click(
      screen.getByRole("tab", { name: SESSIONS_TIMELINE_TAB_RE })
    );
    await screen.findByText("Branch trace quote target");
    selectRenderedText(container, "quote target");
    fireEvent.mouseUp(container.querySelector(".st") as HTMLElement);
    await user.type(
      await screen.findByRole("textbox", { name: "Comment on quote target" }),
      "Branch note"
    );
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(screen.getByText("quote target")).toBeInTheDocument();
    expect(await screen.findByText("Branch note")).toBeInTheDocument();
    expect(commentsApi.postedArtifactIds).toEqual(["session-artifact-s1"]);
    expect(commentsApi.creates).toMatchObject([
      {
        anchor: expect.objectContaining({ selectedText: "quote target" }),
        body: "Branch note",
      },
    ]);

    await user.click(
      screen.getByRole("button", { name: "Jump to quote target" })
    );
    expect(
      document.querySelector("[data-trace-selected-passage]")?.textContent
    ).toBe("quote target");
  });

  it("closes the narrow comments sheet after jumping to a trace passage", async () => {
    stubMatchMedia((query) => query === "(max-width: 1024px)");
    const user = userEvent.setup();
    const detail = makeDetail({
      mergedTrace: [
        {
          type: "say",
          sessionId: "s1",
          t: "2026-06-17T10:05:00.000Z",
          tMs: 0,
          cumCostUsd: null,
          actorName: "alice",
          text: "Narrow trace quote target",
        },
      ],
    });
    traceFixtureByBranch.set(detail.id, detail.mergedTrace);
    const { container } = renderBranchShell(
      <BranchShellView {...baseProps({ detail })} />
    );

    await user.click(
      screen.getByRole("tab", { name: SESSIONS_TIMELINE_TAB_RE })
    );
    selectRenderedText(container, "quote target");
    fireEvent.mouseUp(container.querySelector(".st") as HTMLElement);
    await user.type(
      await screen.findByRole("textbox", { name: "Comment on quote target" }),
      "Narrow branch note"
    );
    await user.click(screen.getByRole("button", { name: "Comment" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Jump to quote target" })
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
    expect(
      document.querySelector("[data-trace-selected-passage]")?.textContent
    ).toBe("quote target");
  });

  it("posts a threaded reply to the rendered Session that owns the selected trace passage", async () => {
    const user = userEvent.setup();
    const detail = makeDetail({
      mergedTrace: [
        {
          type: "say",
          sessionId: "s1",
          t: "2026-06-17T10:05:00.000Z",
          tMs: 0,
          cumCostUsd: null,
          actorName: "alice",
          text: "Branch trace quote target",
        },
      ],
    });
    const { container } = renderBranchShell(
      <BranchShellView {...baseProps({ detail })} />
    );
    traceFixtureByBranch.set(detail.id, detail.mergedTrace);

    await user.click(
      screen.getByRole("tab", { name: SESSIONS_TIMELINE_TAB_RE })
    );
    selectRenderedText(container, "quote target");
    fireEvent.mouseUp(container.querySelector(".st") as HTMLElement);
    await user.type(
      await screen.findByRole("textbox", { name: "Comment on quote target" }),
      "Branch note"
    );
    await user.click(screen.getByRole("button", { name: "Comment" }));
    expect(await screen.findByText("Branch note")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: REPLY_BUTTON_NAME_RE })
    );
    await user.type(
      screen.getByRole("textbox", { name: "Reply to comment" }),
      "Branch reply body"
    );
    await user.click(screen.getByRole("button", { name: "Reply" }));

    const replyText = await screen.findByText("Branch reply body");
    expect(replyText).toBeInTheDocument();
    expect(await screen.findByText("Branch note")).toBeInTheDocument();

    expect(commentsApi.postedArtifactIds).toEqual(["session-artifact-s1"]);
    expect(commentsApi.replyThreadIds).toEqual(["thread-1"]);
    expect(commentsApi.replies).toMatchObject([{ body: "Branch reply body" }]);
  });
  it("shows the next branch's persisted trace comments when the mounted detail changes branches", async () => {
    const user = userEvent.setup();
    const firstDetail = makeDetail({
      id: "b-1",
      branchName: "feature/first",
      mergedTrace: [
        {
          type: "say",
          sessionId: "s1",
          t: "2026-06-17T10:05:00.000Z",
          tMs: 0,
          cumCostUsd: null,
          actorName: "alice",
          text: "First branch quote target",
        },
      ],
    });
    const secondDetail = makeDetail({
      id: "b-2",
      branchName: "feature/second",
      mergedTrace: [
        {
          type: "say",
          sessionId: "s2",
          t: "2026-06-17T10:10:00.000Z",
          tMs: 0,
          cumCostUsd: null,
          actorName: "bob",
          text: "Second branch trace row",
        },
      ],
      sessions: [{ ...makeSession(), sessionId: "s2", name: "Session two" }],
    });
    traceFixtureByBranch.set(firstDetail.id, firstDetail.mergedTrace);
    traceFixtureByBranch.set(secondDetail.id, secondDetail.mergedTrace);
    const { container, rerender } = renderBranchShell(
      <BranchShellView {...baseProps({ detail: firstDetail })} />
    );

    await user.click(
      screen.getByRole("tab", { name: SESSIONS_TIMELINE_TAB_RE })
    );
    selectRenderedText(container, "quote target");
    fireEvent.mouseUp(container.querySelector(".st") as HTMLElement);
    await user.type(
      await screen.findByRole("textbox", { name: "Comment on quote target" }),
      "First branch note"
    );
    await user.click(screen.getByRole("button", { name: "Comment" }));
    expect(await screen.findByText("First branch note")).toBeInTheDocument();

    rerender(
      <BranchShellView
        {...baseProps({ branchId: secondDetail.id, detail: secondDetail })}
      />
    );

    await user.click(
      screen.getByRole("tab", { name: SESSIONS_TIMELINE_TAB_RE })
    );
    expect(
      await screen.findByText("Second branch trace row")
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Show comments rail" })
    );
    await waitFor(() => {
      expect(screen.queryByText("First branch note")).not.toBeInTheDocument();
      expect(screen.getByText("No comments in this view")).toBeInTheDocument();
    });
  });
});

function stubMatchMedia(matcher: (query: string) => boolean) {
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        addEventListener: () => undefined,
        addListener: () => undefined,
        dispatchEvent: () => false,
        matches: matcher(query),
        media: query,
        onchange: null,
        removeEventListener: () => undefined,
        removeListener: () => undefined,
      }) as MediaQueryList
  );
}

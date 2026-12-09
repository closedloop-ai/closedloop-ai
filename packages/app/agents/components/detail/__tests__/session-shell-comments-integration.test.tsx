import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import { CommentsPaneToggle } from "@repo/app/shared/components/comments/comments-pane-toggle";
import { CommentsPaneOpenKey } from "@repo/app/shared/components/comments/use-comments-pane-state";
import { createCommentsHttpFixture } from "@repo/app/shared/storybook/comments-http-fixture";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { populatedAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { selectRenderedText } from "./agent-session-detail-view.test-helpers";

const SESSION = populatedAgentSessionDetailFixture;
const ARTIFACT_ID = "artifact-session-1";
const FIRST_PASSAGE = "shared session detail screen";
const SECOND_PASSAGE = "Please inspect";
const REPLY = "Reply to comment";

afterEach(() => {
  globalThis.localStorage.clear();
  globalThis.getSelection()?.removeAllRanges();
  vi.restoreAllMocks();
});

describe("Session shell unified comment wiring (ISS-10799)", () => {
  it("posts two independently anchored threads and jumps back to the first selected passage", async () => {
    const user = userEvent.setup();
    const api = renderShell();
    expect(
      await postSelection(user, FIRST_PASSAGE, "Summarize the failed tool")
    ).toBeVisible();
    expect(
      await postSelection(user, SECOND_PASSAGE, "Second trace note")
    ).toBeVisible();

    expect(api.creates).toHaveLength(2);
    expect(api.creates[0]).toMatchObject({
      anchor: {
        kind: CommentAnchorKind.Trace,
        row: 0,
        selectedText: FIRST_PASSAGE,
      },
      body: "Summarize the failed tool",
    });
    expect(api.creates[1]).toMatchObject({
      anchor: {
        kind: CommentAnchorKind.Trace,
        row: 0,
        selectedText: SECOND_PASSAGE,
      },
      body: "Second trace note",
    });
    expect(api.postedArtifactIds).toEqual([ARTIFACT_ID, ARTIFACT_ID]);
    await user.click(
      screen.getByRole("button", { name: `Jump to ${FIRST_PASSAGE}` })
    );
    await waitFor(() =>
      expect(
        document.querySelector("[data-trace-selected-passage]")
      ).toHaveTextContent(FIRST_PASSAGE)
    );
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      "0"
    );
  }, 20_000);

  it("keeps a posted thread across header close/reopen and sends its reply through the unified API", async () => {
    const user = userEvent.setup();
    const api = renderShell();
    expect(
      await postSelection(user, FIRST_PASSAGE, "Keep this trace note")
    ).toBeVisible();

    await user.click(
      screen.getByRole("button", { name: "Hide comments rail" })
    );
    expect(screen.queryByText("Keep this trace note")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Show comments rail" })
    );
    expect(await screen.findByText("Keep this trace note")).toBeVisible();
    await user.click(screen.getByRole("button", { name: REPLY }));
    const reply = screen.getByRole("textbox", { name: REPLY });
    fireEvent.change(reply, { target: { value: "A persisted reply" } });
    await user.click(screen.getByRole("button", { name: "Reply" }));

    expect(await screen.findByText("A persisted reply")).toBeVisible();
    expect(api.replies).toEqual([
      expect.objectContaining({ body: "A persisted reply" }),
    ]);
    expect(api.replyThreadIds).toEqual(["thread-1"]);
  }, 20_000);

  it("exposes the canonical keyboard-resizable separator, not a mouse-only legacy handle", async () => {
    renderShell();
    const separator = await screen.findByRole("separator", {
      name: "Resize comments rail",
    });
    expect(separator).toHaveProperty("tabIndex", 0);
    fireEvent.keyDown(separator, { key: "End" });
    expect(separator).toHaveAttribute("aria-valuenow", "560");
    expect(document.querySelector(".sd3-playhead")).toBeNull();
    expect(document.querySelector(".fp-resize")).toBeNull();
  });
});

async function postSelection(
  user: ReturnType<typeof userEvent.setup>,
  passage: string,
  body: string
) {
  const trace = document.querySelector<HTMLElement>(".st");
  if (!trace) {
    throw new Error("Missing Session trace");
  }
  selectRenderedText(trace, passage);
  fireEvent.mouseUp(trace);
  const composer = await screen.findByRole("textbox", {
    name: `Comment on ${passage}`,
  });
  await waitFor(() => expect(composer).toBeEnabled());
  fireEvent.change(composer, { target: { value: body } });
  await user.click(screen.getByRole("button", { name: "Comment" }));
  return screen.findByText(body);
}

function renderShell() {
  const api = createCommentsHttpFixture({
    [SESSION.id]: {
      artifactId: ARTIFACT_ID,
      policyKey: CommentPolicyKey.NativeSession,
    },
  });
  render(
    <AppCoreStoryProviders apiRoutes={api.routes}>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={SESSION}
        titleActions={
          <CommentsPaneToggle openKey={CommentsPaneOpenKey.Session} paneOnTab />
        }
      />
    </AppCoreStoryProviders>
  );
  return api;
}

import { groupIndexForRow } from "@repo/app/shared/components/session-trace/trace-group-lookup";
import { buildTraceGroupsWithIdleRows } from "@repo/app/shared/components/session-trace/trace-groups";
import { buildTranscriptProjection } from "@repo/app/shared/lib/session-trace/transcript-turn-items";
import { createNormalizedSession } from "@repo/lib/harness/types";
import { REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES } from "@repo/lib/security/transcript-line-limits";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import {
  DOWNLOAD_FIXTURE_FILE,
  DOWNLOAD_FIXTURE_ID,
  DOWNLOAD_FIXTURE_SESSION,
  DOWNLOAD_FIXTURE_URL,
} from "../session-transcript-download-fixture";
import { SessionTranscriptPanel } from "../session-transcript-panel";

const LARGE_RESPONSE_NOTICE =
  "Skipped because it contains a large response. Downloading the full transcript is recommended.";

afterEach(() => vi.unstubAllGlobals());

it("keeps oversized notices and their file-save buttons between the surrounding transcript rows", async () => {
  const oversized = transcriptBodyWithText(
    "x".repeat(REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES)
  );
  const body =
    transcriptBodyWithText("before-large-line") +
    oversized +
    oversized +
    transcriptBodyWithText("after-large-line") +
    oversized.trimEnd();
  const makeObjectUrl = vi.fn(() => "blob:transcript");
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => undefined);
  const fetchBytes = vi.fn(() => Promise.resolve(new Response(body)));
  vi.stubGlobal("fetch", fetchBytes);
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = makeObjectUrl;
      static revokeObjectURL = vi.fn();
    }
  );
  try {
    renderPanel();
    const after = await screen.findByText("after-large-line");
    const before = screen.getByText("before-large-line");
    const notice = screen.getAllByText(LARGE_RESPONSE_NOTICE);
    const buttons = screen.getAllByRole("button", {
      name: "Download transcript",
    });
    expect(buttons).toHaveLength(3);
    expect(notice).toHaveLength(3);
    expect(before.compareDocumentPosition(notice[0])).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(notice[1].compareDocumentPosition(after)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(after.compareDocumentPosition(notice[2])).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    await userEvent.click(buttons[1]);
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(fetchBytes).toHaveBeenLastCalledWith(DOWNLOAD_FIXTURE_URL);
    expect(makeObjectUrl).toHaveBeenCalledWith(
      expect.objectContaining({ size: body.length })
    );
  } finally {
    click.mockRestore();
  }
});

it("shows the existing transcript fetch error when saving fails and retains the surrounding rows", async () => {
  const body =
    transcriptBodyWithText("before failure") +
    transcriptBodyWithText(
      "s".repeat(REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES)
    );
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(new Response(body))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
  );
  renderPanel();

  await userEvent.click(
    await screen.findByRole("button", { name: "Download transcript" })
  );
  expect(await screen.findByText("Couldn't load transcript")).toBeVisible();
  expect(screen.getByText("before failure")).toBeVisible();
});

it.each(["2026-07-09T12:00:00.000Z", "2026-07-09T11:59:59.000Z"])(
  "keeps the source boundary ahead of a timestamp tie or inversion at %s",
  (nextTimestamp) => {
    const session = {
      ...createNormalizedSession({
        sessionId: DOWNLOAD_FIXTURE_ID,
        toolUses: [{ name: "Bash", timestamp: "2026-07-09T12:00:00.000Z" }],
        messages: [{ role: "human", timestamp: nextTimestamp, text: "after" }],
      }),
      skippedEntries: [{ lineNumber: 2 }],
      sourceSections: { messages: [1], tools: [0], subagents: [] },
    };
    const { items, notices } = buildTranscriptProjection(session, {
      harness: "claude",
      primaryModel: null,
      humanActor: { name: null, color: "" },
    });
    expect(items.map((item) => item.type)).toEqual(["tools", "prompt"]);
    expect(notices).toEqual([
      {
        lineNumber: 2,
        beforeRow: items[1] && "_row" in items[1] ? items[1]._row : null,
      },
    ]);
  }
);

function renderPanel() {
  render(
    <AppCoreStoryProviders
      apiRoutes={[
        {
          method: "GET",
          path: `/agent-sessions/${DOWNLOAD_FIXTURE_ID}/transcript`,
          respond: () => ({
            sessionId: DOWNLOAD_FIXTURE_ID,
            files: [DOWNLOAD_FIXTURE_FILE],
          }),
        },
      ]}
    >
      <SessionTranscriptPanel session={DOWNLOAD_FIXTURE_SESSION} />
    </AppCoreStoryProviders>
  );
}

it("anchors a skipped line to the surviving source row after an empty timestamp", () => {
  const session = {
    ...createNormalizedSession({
      sessionId: DOWNLOAD_FIXTURE_ID,
      messages: [
        { role: "human", timestamp: " ", text: "dropped" },
        { role: "human", timestamp: "2026-07-09T12:00:00.000Z", text: "after" },
      ],
    }),
    skippedEntries: [{ lineNumber: 2 }],
    sourceSections: { messages: [0, 1], tools: [], subagents: [] },
  };
  const { items, notices } = buildTranscriptProjection(session, {
    harness: "opencode",
    primaryModel: null,
    humanActor: { name: null, color: "" },
  });
  expect(items).toEqual([expect.objectContaining({ _row: 0, text: "after" })]);
  expect(notices).toEqual([{ lineNumber: 2, beforeRow: 0 }]);
});

it("finds the exact trace row within a group after source sections reorder rows", () => {
  const session = {
    ...createNormalizedSession({
      sessionId: DOWNLOAD_FIXTURE_ID,
      messages: [
        { role: "human", timestamp: "2026-07-09T12:00:00.000Z", text: "first" },
        {
          role: "human",
          timestamp: "2026-07-09T12:00:02.000Z",
          text: "second",
        },
        {
          role: "human",
          timestamp: "2026-07-09T12:00:01.000Z",
          text: "after skip",
        },
      ],
    }),
    skippedEntries: [{ lineNumber: 3 }],
    sourceSections: { messages: [0, 0, 1], tools: [], subagents: [] },
  };
  const { items, notices } = buildTranscriptProjection(session, {
    harness: "claude",
    primaryModel: null,
    humanActor: { name: null, color: "" },
  });
  const groups = buildTraceGroupsWithIdleRows(
    items,
    notices.map((notice) => ({ ...notice, content: null }))
  );
  expect(groups.map(({ kind }) => kind)).toEqual([
    "msg",
    "inlineNotice",
    "msg",
  ]);
  expect(groupIndexForRow(groups, 2)).toBe(0);
  expect(groupIndexForRow(groups, 1)).toBe(2);
});

function transcriptBodyWithText(text: string): string {
  return `${JSON.stringify({
    type: "user",
    timestamp: "2026-07-09T12:00:00.000Z",
    message: { role: "user", content: text },
  })}\n`;
}

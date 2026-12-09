import { createHash } from "node:crypto";
import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import { Harness } from "@repo/lib/harness/types";
import { afterEach, expect, it, vi } from "vitest";
import { MAIN_FILE_KEY } from "../../transcript-availability";
import { transcriptReadService } from "../../transcript-read-service";
import { readRetainedCreationClaims } from "./retained-creation-claims";

const session = {
  artifactId: "session",
  externalSessionId: "external",
  harness: Harness.Claude,
};
const archive = JSON.stringify({
  type: "assistant",
  timestamp: "2026-11-17T12:00:00Z",
  uuid: "c0f334ae-5fab-437b-a175-6873428de112",
  message: {
    role: "assistant",
    model: "claude",
    content: [
      {
        type: "tool_use",
        id: "created",
        name: "mcp__closedloop__create-document",
        input: { title: "Plan" },
      },
      {
        type: "tool_use",
        id: "read",
        name: "mcp__closedloop__get-document",
        input: { slug: "PRD-1" },
      },
    ],
  },
});
const digest = createHash("sha256").update(archive).digest("hex");

function serveArchive(hash: string | null, body = archive) {
  const descriptor = vi
    .spyOn(transcriptReadService, "findTranscriptAccess")
    .mockResolvedValue({
      sessionId: session.artifactId,
      files: [
        {
          fileKey: MAIN_FILE_KEY,
          url: "https://archive.invalid/main",
          byteSize: Buffer.byteLength(body),
          availability: TranscriptAvailability.Stale,
          rawSha256: hash,
          uploadedAt: null,
          lastObservedAt: null,
          permanentFailureReason: null,
        },
      ],
    });
  const fetchArchive = vi.fn(() => Promise.resolve(new Response(body)));
  vi.stubGlobal("fetch", fetchArchive);
  return { descriptor, fetchArchive };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("parses only create claims from the verified, session-scoped main transcript", async () => {
  const { descriptor } = serveArchive(digest);
  const claims = await readRetainedCreationClaims("org", session);
  expect(descriptor).toHaveBeenCalledWith({
    id: session.artifactId,
    organizationId: "org",
    fileKey: MAIN_FILE_KEY,
    requestedTargetOnly: true,
  });
  expect(claims.map((claim) => claim.operationKind)).toEqual([
    OperationKind.Create,
  ]);
});
it("preserves a native Codex create result’s operation receipt in the archived claim", async () => {
  const operationId = "clop_01a14224-9b59-77ba-b518-16aaa9880991";
  const timestamp = "2026-11-17T12:00:00Z";
  const body = [
    JSON.stringify({
      type: "session_meta",
      timestamp,
      payload: { cwd: "/workspace/project", cli_version: "0.162.1" },
    }),
    JSON.stringify({
      type: "event_msg",
      timestamp,
      payload: {
        type: "item_completed",
        item: {
          type: "McpToolCall",
          id: "created",
          server: "closedloop",
          tool: "create_document",
          arguments: { title: "Plan" },
          status: "completed",
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  slug: "PRD-1",
                  operationReceipt: {
                    operationId,
                    outcome: OperationReceiptOutcome.Committed,
                  },
                }),
              },
            ],
          },
        },
        started_at_ms: Date.parse(timestamp),
        completed_at_ms: Date.parse(timestamp),
      },
    }),
  ].join("\n");
  serveArchive(createHash("sha256").update(body).digest("hex"), body);
  expect(
    await readRetainedCreationClaims("org", {
      ...session,
      harness: Harness.Codex,
    })
  ).toMatchObject([
    { operationKind: OperationKind.Create, operationIds: [operationId] },
  ]);
});
it("refuses an archive without a digest before downloading it", async () => {
  const { fetchArchive } = serveArchive(null);
  await expect(readRetainedCreationClaims("org", session)).rejects.toThrow(
    "unverified"
  );
  expect(fetchArchive).not.toHaveBeenCalled();
});
it("rejects a same-length replacement when its bytes differ from the descriptor", async () => {
  serveArchive("a".repeat(64));
  await expect(readRetainedCreationClaims("org", session)).rejects.toThrow(
    "bytes differ"
  );
});

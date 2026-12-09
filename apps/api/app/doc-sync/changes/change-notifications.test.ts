import { Result } from "@repo/api/src/types/result";
import {
  type DocSyncChangeCallback,
  DocSyncChangeSource,
  DocSyncMentionKind,
} from "@repo/realtime-contract/doc-sync-internal";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tasks: [] as Promise<unknown>[],
  documentMentions: vi.fn(),
}));
vi.mock("@vercel/functions", () => ({
  waitUntil: (task: Promise<unknown>) => {
    mocks.tasks.push(task);
  },
}));
vi.mock("@/app/notifications/service", () => ({
  notificationService: { documentMentions: mocks.documentMentions },
}));

import { docSyncChangeService } from "./change-service";

afterEach(async () => {
  await Promise.all(mocks.tasks.splice(0));
  vi.resetAllMocks();
});
const change: DocSyncChangeCallback = {
  callbackId: "6f1c2b9e-3d4a-4c5b-8e7f-0a1b2c3d4e5f",
  documentName: "org:artifact:DOC-1",
  sources: [DocSyncChangeSource.Connection],
  editorUserIds: ["actor-a", "actor-b"],
  firstChangedAt: "2026-11-10T01:00:00.000Z",
  lastChangedAt: "2026-11-10T01:00:00.000Z",
  mentions: [],
  mentionsTruncated: false,
};
describe("doc-sync callback notification wiring", () => {
  it("dispatches each newly mentioned recipient with its own authenticated actor", async () => {
    mocks.documentMentions.mockResolvedValue(Result.ok(undefined));
    await docSyncChangeService.receive({
      documentId: "doc",
      organizationId: "org",
      change: {
        ...change,
        mentions: [
          { kind: DocSyncMentionKind.User, id: "recipient-a", actorIndex: 0 },
          { kind: DocSyncMentionKind.User, id: "recipient-b", actorIndex: 1 },
          { kind: DocSyncMentionKind.User, id: "legacy" },
          { kind: DocSyncMentionKind.Group, id: "group", actorIndex: 0 },
        ],
      },
    });
    await Promise.all(mocks.tasks);
    expect(mocks.documentMentions.mock.calls).toEqual([
      [
        {
          organizationId: "org",
          artifactId: "doc",
          actorId: "actor-a",
          mentionedUserIds: ["recipient-a"],
        },
      ],
      [
        {
          organizationId: "org",
          artifactId: "doc",
          actorId: "actor-b",
          mentionedUserIds: ["recipient-b"],
        },
      ],
    ]);
  });
  it("leaves legacy and unresolvable attribution silent", async () => {
    await docSyncChangeService.receive({
      documentId: "doc",
      organizationId: "org",
      change: {
        ...change,
        mentions: [
          { kind: DocSyncMentionKind.User, id: "legacy" },
          { kind: DocSyncMentionKind.User, id: "unknown", actorIndex: 99 },
        ],
      },
    });
    expect(mocks.documentMentions).not.toHaveBeenCalled();
    expect(mocks.tasks).toHaveLength(0);
  });
});

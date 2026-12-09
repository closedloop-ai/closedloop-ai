import type { Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { adoptPendingIssueCommentPublication } from "./comment-publication-adoption";

const org = "01900000-0000-7000-8000-000000000001";
const commentId = "01900000-0000-7000-8000-000000000002";
const source = {
  id: 1,
  node_id: "C1",
  body: `Local body\n\n[View in ClosedLoop](https://app.closedloop.ai/org/issues/ISS-1)\n<!-- closedloop-comment:${org}:${commentId} -->`,
  html_url: "https://github.com/o/r/issues/1#issuecomment-1",
  created_at: "2026-12-04T00:00:00Z",
  updated_at: "2026-12-04T00:00:00Z",
  user: { id: 42, login: "original" },
};
const pending = {
  id: "mapping",
  issueMirrorId: "issue",
  commentId,
  source: { createAttempted: true, githubUserId: "42", actorId: "actor" },
  comment: { authorId: "actor" },
};
const h = { lock: vi.fn(), find: vi.fn(), bind: vi.fn(), actor: vi.fn() };
const db = {
  $executeRaw: h.lock,
  gitHubIssueCommentMirror: { findFirst: h.find, updateMany: h.bind },
  user: { findFirst: h.actor },
};
beforeEach(() => {
  vi.clearAllMocks();
  h.find.mockResolvedValue(pending);
  h.bind.mockResolvedValue({ count: 1 });
  h.actor.mockResolvedValue({ id: "actor" });
});
const adopt = (raw = source) =>
  adoptPendingIssueCommentPublication(
    db as unknown as Prisma.TransactionClient,
    org,
    "issue",
    raw
  );
describe("pending native comment adoption", () => {
  it("binds a source webhook arriving before the POST receipt to the existing native comment", async () => {
    expect(await adopt()).toEqual(pending);
    expect(h.bind).toHaveBeenCalledWith({
      where: {
        id: "mapping",
        organizationId: org,
        issueMirrorId: "issue",
        providerId: null,
      },
      data: { providerId: "1", providerNodeId: "C1", url: source.html_url },
    });
    expect(h.find.mock.calls[0][0].where).toEqual({
      organizationId: org,
      issueMirrorId: "issue",
      commentId,
      providerId: null,
    });
  });
  it("never trusts a marker from another GitHub actor", async () => {
    expect(
      await adopt({ ...source, user: { id: 99, login: "other" } })
    ).toBeNull();
    expect(h.bind).not.toHaveBeenCalled();
  });
  it("does not adopt a native comment that never attempted source publication", async () => {
    h.find.mockResolvedValue({
      ...pending,
      source: { ...pending.source, createAttempted: false },
    });
    expect(await adopt()).toBeNull();
    expect(h.bind).not.toHaveBeenCalled();
  });
  it("checks that the native author matches the queued original publisher", async () => {
    h.find.mockResolvedValue({ ...pending, comment: { authorId: "other" } });
    expect(await adopt()).toBeNull();
    expect(h.bind).not.toHaveBeenCalled();
  });
  it("revalidates the publisher's active organization membership", async () => {
    h.actor.mockResolvedValue(null);
    expect(await adopt()).toBeNull();
    expect(h.bind).not.toHaveBeenCalled();
    expect(h.actor).toHaveBeenCalledWith({
      where: { id: "actor", organizationId: org, active: true },
      select: { id: true },
    });
  });
  it("rejects cross-org markers before touching the database", async () => {
    expect(
      await adopt({
        ...source,
        body: source.body.replace(org, "01900000-0000-7000-8000-000000000099"),
      })
    ).toBeNull();
    expect(h.find).not.toHaveBeenCalled();
  });
  it("does not claim adoption after a competing receipt already bound the mapping", async () => {
    h.bind.mockResolvedValue({ count: 0 });
    expect(await adopt()).toBeNull();
  });
  it("does not infer identity from ordinary body text", async () => {
    expect(await adopt({ ...source, body: "A GitHub comment" })).toBeNull();
    expect(h.lock).not.toHaveBeenCalled();
  });
});

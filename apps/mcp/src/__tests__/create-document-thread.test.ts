import { beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { registerCreateDocumentThread } from "../tools/create-document-thread.js";
import {
  expectIssue,
  NON_EMPTY_STRING_REJECTION,
  UUID_REJECTION,
} from "./fixtures/zod-issues.js";

const USER_ONE = "11111111-1111-4111-8111-111111111111";
const USER_TWO = "22222222-2222-4222-8222-222222222222";

const registerTool = vi.fn();
const apiClient = {
  post: vi.fn(),
};

describe("create-document-thread MCP tool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerCreateDocumentThread({ registerTool } as never, apiClient as never);
  });

  it("includes anchorText in the POST body when provided", async () => {
    apiClient.post.mockResolvedValue({ id: "thread-1" });

    await registeredHandler()?.({
      documentId: "FEA-42",
      body: "Please review this passage",
      anchorText: "specific text to anchor",
    });

    expect(apiClient.post).toHaveBeenCalledWith("/documents/FEA-42/threads", {
      body: "Please review this passage",
      anchorText: "specific text to anchor",
    });
  });

  it("omits anchorText from the POST body when not provided", async () => {
    apiClient.post.mockResolvedValue({ id: "thread-1" });

    await registeredHandler()?.({
      documentId: "FEA-42",
      body: "Unanchored artifact-level comment",
    });

    const calledBody = apiClient.post.mock.calls[0]?.[1] as Record<
      string,
      unknown
    >;
    expect(calledBody).toEqual({ body: "Unanchored artifact-level comment" });
    expect(calledBody).not.toHaveProperty("anchorText");
  });

  it("sends mentions in the POST body when provided", async () => {
    apiClient.post.mockResolvedValue({ id: "thread-1" });

    await registeredHandler()?.({
      documentId: "ISS-42",
      body: "Please review, @Saffi",
      mentions: [USER_ONE, USER_TWO],
    });

    expect(apiClient.post).toHaveBeenCalledWith("/documents/ISS-42/threads", {
      body: "Please review, @Saffi",
      mentions: [USER_ONE, USER_TWO],
    });
  });

  it("sends mentions beside anchorText on an anchored comment", async () => {
    apiClient.post.mockResolvedValue({ id: "thread-1" });

    await registeredHandler()?.({
      documentId: "ISS-42",
      body: "Look here, @Saffi",
      anchorText: "specific text",
      mentions: [USER_ONE],
    });

    expect(apiClient.post).toHaveBeenCalledWith("/documents/ISS-42/threads", {
      body: "Look here, @Saffi",
      anchorText: "specific text",
      mentions: [USER_ONE],
    });
  });

  it("accepts a list of user uuids and rejects a malformed id beside a valid one", () => {
    const mentionsSchema = registeredSchema()?.mentions as
      | z.ZodType
      | undefined;

    expect(mentionsSchema?.safeParse([USER_ONE, USER_TWO]).success).toBe(true);
    expectIssue(
      mentionsSchema?.safeParse([USER_ONE, "not-a-uuid"]),
      [1],
      UUID_REJECTION
    );
    expectIssue(mentionsSchema?.safeParse([""]), [0], UUID_REJECTION);
    expect(mentionsSchema?.safeParse("not-a-list").success).toBe(false);
  });

  it("tells the caller what the body must carry for a mention to be placed", () => {
    const mentionsDescription = registeredSchema()?.mentions?.description ?? "";

    expect(mentionsDescription).toContain("list-users");
    expect(mentionsDescription).toContain('"@First Last"');
    expect(mentionsDescription).toContain('"@email"');
    expect(mentionsDescription).toContain("renders as plain text");
    expect(mentionsDescription).toContain(
      "Liveblocks comment store ignores every id"
    );
  });

  it("describes unanchored comments as Liveblocks artifact-level comments", () => {
    const registration = registerTool.mock.calls[0]?.[1];
    const description = registration?.description ?? "";
    const anchorTextDescription =
      registeredSchema()?.anchorText?.description ?? "";

    expect(description).toContain("Liveblocks-backed comment thread");
    expect(description).toContain(
      "unanchored Liveblocks artifact-level document comment"
    );
    expect(anchorTextDescription).toContain(
      "unanchored Liveblocks artifact-level document comment"
    );
  });

  it("rejects an empty string for anchorText via schema validation", () => {
    const schema = registeredSchema();
    const anchorTextSchema = schema?.anchorText as z.ZodType | undefined;
    expectIssue(
      anchorTextSchema?.safeParse(""),
      [],
      NON_EMPTY_STRING_REJECTION
    );
  });
});

function registeredHandler():
  | ((input: {
      documentId: string;
      body: string;
      anchorText?: string;
      mentions?: string[];
    }) => Promise<{ content?: { text?: string }[] }>)
  | undefined {
  return registerTool.mock.calls[0]?.[2];
}

function registeredSchema(): Record<string, z.ZodType> | undefined {
  return registerTool.mock.calls[0]?.[1]?.inputSchema;
}

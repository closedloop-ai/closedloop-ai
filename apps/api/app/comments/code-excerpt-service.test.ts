import { CodeCommentSide } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentCodeExcerptStatus } from "@repo/api/src/types/comment-code-excerpt";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { Result } from "@repo/api/src/types/result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getThread: vi.fn(),
  findRepository: vi.fn(),
  readFile: vi.fn(),
  withClient: vi.fn(),
}));

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule();
});
vi.mock("@/app/comments/service", () => ({
  commentsService: { getThread: mocks.getThread },
}));
vi.mock("@repo/github/file-content", () => ({
  getBoundedFileContentAtRef: mocks.readFile,
}));
vi.mock("@/lib/github/installation-client", () => ({
  readWithInstallationClient: mocks.withClient,
}));

import { withDb } from "@repo/database";
import {
  commentCodeExcerptService,
  excerptLines,
} from "./code-excerpt-service";

const viewer = { organizationId: "org-1", userId: "user-1" };
const FILE = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n");

function codeThread(over: Record<string, unknown> = {}) {
  return Result.ok({
    anchor: {
      kind: CommentAnchorKind.Code,
      repository: "acme/web",
      commitSha: "abc123",
      path: "src/a.ts",
      side: CodeCommentSide.Right,
      startLine: 10,
      endLine: 12,
      ...over,
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findRepository.mockResolvedValue({
    owner: "acme",
    name: "web",
    installation: { installationId: "inst-1" },
  });
  vi.mocked(withDb).mockImplementation(((fn: (db: unknown) => unknown) =>
    fn({
      gitHubInstallationRepository: { findFirst: mocks.findRepository },
    })) as never);
  mocks.withClient.mockImplementation(
    (_id: string, read: (o: unknown) => unknown) => read({})
  );
  mocks.readFile.mockResolvedValue({ status: "found", content: FILE });
});

describe("commentCodeExcerptService.read", () => {
  it("returns the commented lines with context, read at the thread's commit", async () => {
    mocks.getThread.mockResolvedValue(codeThread());

    const result = await commentCodeExcerptService.read({
      viewer,
      threadId: "t1",
    });

    expect(mocks.readFile).toHaveBeenCalledWith(
      {},
      "acme",
      "web",
      "src/a.ts",
      "abc123",
      expect.any(Number)
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        status: CommentCodeExcerptStatus.Found,
        startLine: 10,
        endLine: 12,
      },
    });
    const lines =
      result.ok && "lines" in result.value ? result.value.lines : [];
    expect(lines.map((l) => l.number)).toEqual([
      7, 8, 9, 10, 11, 12, 13, 14, 15,
    ]);
    expect(lines.filter((l) => l.commented).map((l) => l.number)).toEqual([
      10, 11, 12,
    ]);
  });

  it("scopes the installation lookup to the viewer's organization", async () => {
    mocks.getThread.mockResolvedValue(codeThread());

    await commentCodeExcerptService.read({ viewer, threadId: "t1" });

    expect(mocks.findRepository).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          fullName: "acme/web",
          installation: expect.objectContaining({ organizationId: "org-1" }),
        }),
      })
    );
  });

  it("passes a thread the viewer cannot read through as its error", async () => {
    mocks.getThread.mockResolvedValue(Result.err(CommentErrorCode.NotFound));

    const result = await commentCodeExcerptService.read({
      viewer,
      threadId: "t1",
    });

    expect(result).toEqual(Result.err(CommentErrorCode.NotFound));
    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it.each([
    ["a removed-side line", { side: CodeCommentSide.Left }],
    ["an outdated comment", { endLine: null }],
  ])(
    "is unavailable for %s, never lines that may be wrong",
    async (_n, over) => {
      mocks.getThread.mockResolvedValue(codeThread(over));

      const result = await commentCodeExcerptService.read({
        viewer,
        threadId: "t1",
      });

      expect(result).toEqual(
        Result.ok({ status: CommentCodeExcerptStatus.Unavailable })
      );
      expect(mocks.readFile).not.toHaveBeenCalled();
    }
  );

  it("is unavailable when the thread is not on code", async () => {
    mocks.getThread.mockResolvedValue(
      Result.ok({ anchor: { kind: CommentAnchorKind.Artifact } })
    );

    expect(
      await commentCodeExcerptService.read({ viewer, threadId: "t1" })
    ).toEqual(Result.ok({ status: CommentCodeExcerptStatus.Unavailable }));
  });

  it("is unavailable when the repository has no active installation in the org", async () => {
    mocks.getThread.mockResolvedValue(codeThread());
    mocks.findRepository.mockResolvedValue(null);

    expect(
      await commentCodeExcerptService.read({ viewer, threadId: "t1" })
    ).toEqual(Result.ok({ status: CommentCodeExcerptStatus.Unavailable }));
  });

  it("is unavailable, not a 500, when GitHub rejects the read (a rate limit 403)", async () => {
    mocks.getThread.mockResolvedValue(codeThread());
    mocks.readFile.mockRejectedValue(
      Object.assign(new Error("rate limited"), { status: 403 })
    );

    expect(
      await commentCodeExcerptService.read({ viewer, threadId: "t1" })
    ).toEqual(Result.ok({ status: CommentCodeExcerptStatus.Unavailable }));
  });

  it("is unavailable when the file cannot be read", async () => {
    mocks.getThread.mockResolvedValue(codeThread());
    mocks.readFile.mockResolvedValue({ status: "missing" });

    expect(
      await commentCodeExcerptService.read({ viewer, threadId: "t1" })
    ).toEqual(Result.ok({ status: CommentCodeExcerptStatus.Unavailable }));
  });
});

describe("excerptLines", () => {
  it("stays inside the file and caps the commented range", () => {
    const lines = excerptLines(FILE, 1, 40);

    expect(lines[0]?.number).toBe(1);
    expect(lines.filter((l) => l.commented)).toHaveLength(25);
    expect(lines.at(-1)?.number).toBe(28);
  });
});

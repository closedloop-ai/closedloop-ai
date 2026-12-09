import { CodeCommentSide } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import {
  type CommentCodeExcerptDto,
  type CommentCodeExcerptLine,
  CommentCodeExcerptStatus,
} from "@repo/api/src/types/comment-code-excerpt";
import type { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { Result } from "@repo/api/src/types/result";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import { getBoundedFileContentAtRef } from "@repo/github/file-content";
import { log } from "@repo/observability/log";
import { commentsService } from "@/app/comments/service";
import type { CommentViewer } from "@/app/comments/service/comment-capabilities";
import { readWithInstallationClient } from "@/lib/github/installation-client";

const MAX_FILE_BYTES = 1024 * 1024;
const CONTEXT_LINES = 3;
const MAX_COMMENTED_LINES = 25;
const UNAVAILABLE = { status: CommentCodeExcerptStatus.Unavailable } as const;
const LINE_BREAK = /\r?\n/;

export const commentCodeExcerptService = {
  async read(input: {
    viewer: CommentViewer;
    threadId: string;
  }): Promise<Result<CommentCodeExcerptDto, CommentErrorCode>> {
    const thread = await commentsService.getThread(input);
    if (!thread.ok) {
      return thread;
    }
    const anchor = thread.value.anchor;
    if (anchor?.kind !== CommentAnchorKind.Code) {
      return Result.ok(UNAVAILABLE);
    }
    if (anchor.side === CodeCommentSide.Left || anchor.endLine === null) {
      return Result.ok(UNAVAILABLE);
    }
    const endLine = anchor.endLine;
    const startLine = Math.min(anchor.startLine ?? endLine, endLine);
    const repository = await findInstallationRepository(
      input.viewer.organizationId,
      anchor.repository
    );
    if (!repository) {
      return Result.ok(UNAVAILABLE);
    }
    const file = await readFile(repository, anchor.path, anchor.commitSha);
    if (file.status !== "found") {
      log.warn("[comments/code-excerpt] File not read", {
        threadId: input.threadId,
        status: file.status,
      });
      return Result.ok(UNAVAILABLE);
    }
    return Result.ok({
      status: CommentCodeExcerptStatus.Found,
      repository: anchor.repository,
      path: anchor.path,
      commitSha: anchor.commitSha,
      startLine,
      endLine,
      lines: excerptLines(file.content, startLine, endLine),
    });
  },
};

export function excerptLines(
  content: string,
  startLine: number,
  endLine: number
): CommentCodeExcerptLine[] {
  const all = content.split(LINE_BREAK);
  const first = Math.max(1, startLine);
  const last = Math.min(all.length, endLine, first + MAX_COMMENTED_LINES - 1);
  const from = Math.max(1, first - CONTEXT_LINES);
  const to = Math.min(all.length, last + CONTEXT_LINES);
  const lines: CommentCodeExcerptLine[] = [];
  for (let number = from; number <= to; number += 1) {
    lines.push({
      number,
      text: all[number - 1] ?? "",
      commented: number >= first && number <= last,
    });
  }
  return lines;
}

async function readFile(
  repository: { installationId: string; owner: string; name: string },
  path: string,
  ref: string
): Promise<{ status: "found"; content: string } | { status: "unread" }> {
  try {
    const read = await readWithInstallationClient(
      repository.installationId,
      (octokit) =>
        getBoundedFileContentAtRef(
          octokit,
          repository.owner,
          repository.name,
          path,
          ref,
          MAX_FILE_BYTES
        )
    );
    return read.status === "found"
      ? { status: "found", content: read.content }
      : { status: "unread" };
  } catch (error) {
    log.warn("[comments/code-excerpt] File read failed", {
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return { status: "unread" };
  }
}

async function findInstallationRepository(
  organizationId: string,
  fullName: string
): Promise<{ installationId: string; owner: string; name: string } | null> {
  const repository = await withDb((db) =>
    db.gitHubInstallationRepository.findFirst({
      where: {
        fullName,
        removedAt: null,
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      select: {
        owner: true,
        name: true,
        installation: { select: { installationId: true } },
      },
    })
  );
  return repository
    ? {
        installationId: repository.installation.installationId,
        owner: repository.owner,
        name: repository.name,
      }
    : null;
}

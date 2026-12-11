import "server-only";

import type { Prisma, PrismaClient } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import {
  type EvidenceAuthor,
  earliestAuthorsByHash,
} from "./author-evidence-order";
import { AUTHORED_REVISION_SOURCE } from "./authored-revision-source";
import {
  CLOSED_LOOP_AUTHOR_USER_SELECT,
  closedLoopUserAuthor,
} from "./closed-loop-user-author";

type CanvasAuthorClient = Pick<
  PrismaClient,
  "agentComponentVersion" | "definitionVersionEditor"
>;

export const CANVAS_AUTHOR_READ_CHUNK_SIZE = 1000;

export async function resolveCanvasAuthorsByDefinitionHash(
  db: CanvasAuthorClient,
  organizationId: string,
  definitionHashes: readonly string[]
): Promise<Map<string, EvidenceAuthor[]>> {
  const authored = (
    await mapWithDbConcurrency(
      chunksOf([...new Set(definitionHashes)], CANVAS_AUTHOR_READ_CHUNK_SIZE),
      (chunk) =>
        db.agentComponentVersion.findMany({
          where: {
            organizationId,
            source: AUTHORED_REVISION_SOURCE,
            authoredBy: { organizationId },
            definitionVersion: {
              organizationId,
              definitionHash: { in: chunk },
            },
          },
          select: AUTHORED_REVISION_SELECT,
        })
    )
  ).flat();
  const editorPairs = await readEditorPairs(
    db,
    authored.flatMap((row) =>
      row.definitionVersionId ? [row.definitionVersionId] : []
    )
  );
  return earliestAuthorsByHash(
    authored.flatMap((row) => {
      const author = canvasAuthorOf(row, editorPairs);
      const hash = row.definitionVersion?.definitionHash;
      return author && hash ? [{ hash, author }] : [];
    })
  );
}

const AUTHORED_REVISION_SELECT = {
  definitionVersionId: true,
  createdAt: true,
  definitionVersion: { select: { definitionHash: true } },
  authoredBy: { select: CLOSED_LOOP_AUTHOR_USER_SELECT },
} satisfies Prisma.AgentComponentVersionSelect;

type AuthoredRevisionRow = Prisma.AgentComponentVersionGetPayload<{
  select: typeof AUTHORED_REVISION_SELECT;
}>;

async function readEditorPairs(
  db: CanvasAuthorClient,
  definitionVersionIds: readonly string[]
): Promise<Set<string>> {
  const pages = await mapWithDbConcurrency(
    chunksOf([...new Set(definitionVersionIds)], CANVAS_AUTHOR_READ_CHUNK_SIZE),
    (chunk) =>
      db.definitionVersionEditor.findMany({
        where: { definitionVersionId: { in: chunk } },
        select: { definitionVersionId: true, userId: true },
      })
  );
  return new Set(
    pages
      .flat()
      .map((row) => editorPairKey(row.definitionVersionId, row.userId))
  );
}

function canvasAuthorOf(
  row: AuthoredRevisionRow,
  editorPairs: ReadonlySet<string>
): EvidenceAuthor | null {
  const user = row.authoredBy;
  if (
    !(
      user &&
      row.definitionVersionId &&
      editorPairs.has(editorPairKey(row.definitionVersionId, user.id))
    )
  ) {
    return null;
  }
  return closedLoopUserAuthor(user, row.createdAt);
}

function editorPairKey(definitionVersionId: string, userId: string): string {
  return `${definitionVersionId}\0${userId}`;
}

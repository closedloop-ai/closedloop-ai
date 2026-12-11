import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { withDb } from "@repo/database";
import { MAIN_FILE_KEY } from "@/app/agent-sessions/transcript-availability";
import {
  TranscriptIdentityOrigin,
  transcriptSearchIndexService,
} from "@/app/search/transcript-search-indexer";
import { mapWithDbConcurrency } from "@/lib/db-fanout";

const PAGE_SIZE = 200;

type TranscriptIdentityRow = {
  id: string;
  organizationId: string;
  computeTargetId: string;
  externalSessionId: string;
};

async function runBackfill(): Promise<{ scanned: number; indexed: number }> {
  let scanned = 0;
  let indexed = 0;
  let cursorId: string | null = null;

  for (;;) {
    const page = await readPage(cursorId);
    if (page.length === 0) {
      break;
    }
    scanned += page.length;

    const results = await mapWithDbConcurrency(page, (row) => indexOne(row));
    indexed += results.filter(Boolean).length;

    if (page.length < PAGE_SIZE) {
      break;
    }
    cursorId = page.at(-1)?.id ?? null;
    if (cursorId === null) {
      break;
    }
  }

  return { scanned, indexed };
}

async function indexOne(row: TranscriptIdentityRow): Promise<boolean> {
  try {
    return await transcriptSearchIndexService.index({
      organizationId: row.organizationId,
      computeTargetId: row.computeTargetId,
      externalSessionId: row.externalSessionId,
      fileKey: MAIN_FILE_KEY,
      identityOrigin: TranscriptIdentityOrigin.Stored,
    });
  } catch (error) {
    console.error(
      `[backfill-transcript-search] failed to index transcript ${row.id}:`,
      error
    );
    return false;
  }
}

function readPage(cursorId: string | null): Promise<TranscriptIdentityRow[]> {
  return withDb((db) =>
    db.sessionTranscript.findMany({
      where: {
        fileKey: MAIN_FILE_KEY,
        uploadStatus: TranscriptUploadStatus.Uploaded,
        organization: { is: { searchIncludeTranscripts: true } },
      },
      orderBy: { id: "asc" },
      take: PAGE_SIZE,
      ...(cursorId === null ? {} : { cursor: { id: cursorId }, skip: 1 }),
      select: {
        id: true,
        organizationId: true,
        computeTargetId: true,
        externalSessionId: true,
      },
    })
  );
}

async function main(): Promise<void> {
  const { scanned, indexed } = await runBackfill();
  console.info(
    `[backfill-transcript-search] done: scanned ${scanned} uploaded main transcript(s), indexed ${indexed} session(s).`
  );
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url ===
    pathToFileURL(realpathSync(resolve(process.argv[1]))).href;

if (isDirectRun) {
  main().catch((error) => {
    console.error("[backfill-transcript-search] failed:", error);
    process.exitCode = 1;
  });
}

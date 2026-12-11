/**
 * ISS-10182: both retention sweeps reclaim a pre-ISS-8125 RAW transcript row
 * whose session's `externalSessionId` is stored PROJECTED.
 *
 * Driven against a stateful fake that models the two facts the bug lives in:
 * the cascade's `onDelete: SetNull` on `sessionDetailId`, and Prisma's `where`
 * semantics for the `OR` / `in` shapes the sweeps emit — so a sweep that reads
 * the link after the delete, or omits it, reclaims nothing.
 */
import { describe, expect, it, vi } from "vitest";
import {
  INDEX_KEY_MAX_BYTES,
  projectIndexKey,
} from "@/lib/index-key-projection";
import { purgePhantomSessionsBatch } from "./phantom-retention-service";
import { purgeExpiredSessionsBatch } from "./retention-service";

vi.mock("@repo/aws/transcript-storage", () => ({
  deleteTranscriptObjects: vi.fn(),
}));

const RAW_SESSION_ID = "s".repeat(INDEX_KEY_MAX_BYTES + 1);
const PROJECTED_SESSION_ID = projectIndexKey(RAW_SESSION_ID).value;

type TranscriptRow = {
  id: string;
  computeTargetId: string;
  externalSessionId: string;
  sessionDetailId: string | null;
  objectStorageKey: string;
};

type InFilter = { in: string[] };
type TranscriptWhere = {
  OR?: TranscriptWhere[];
  id?: InFilter;
  computeTargetId?: string;
  externalSessionId?: InFilter;
  sessionDetailId?: InFilter;
};

function matches(row: TranscriptRow, where: TranscriptWhere): boolean {
  if (where.OR && !where.OR.some((arm) => matches(row, arm))) {
    return false;
  }
  if (where.id && !where.id.in.includes(row.id)) {
    return false;
  }
  if (
    where.computeTargetId !== undefined &&
    where.computeTargetId !== row.computeTargetId
  ) {
    return false;
  }
  if (
    where.externalSessionId &&
    !where.externalSessionId.in.includes(row.externalSessionId)
  ) {
    return false;
  }
  return !(
    where.sessionDetailId &&
    !(
      row.sessionDetailId !== null &&
      where.sessionDetailId.in.includes(row.sessionDetailId)
    )
  );
}

function transcript(overrides: Partial<TranscriptRow>): TranscriptRow {
  return {
    id: "t-raw",
    computeTargetId: "ct1",
    externalSessionId: RAW_SESSION_ID,
    sessionDetailId: "a1",
    objectStorageKey: "transcripts/a1/raw",
    ...overrides,
  };
}

function fakeDb(
  session: { artifactId: string; externalSessionId: string },
  initial: TranscriptRow[]
) {
  let transcripts = initial.map((row) => ({ ...row }));
  let sessions = [{ ...session, computeTargetId: "ct1" }];
  const db = {
    sessionDetail: {
      findMany: vi.fn(() => Promise.resolve(sessions.map((s) => ({ ...s })))),
    },
    artifact: {
      deleteMany: vi.fn(({ where }: { where: { id: InFilter } }) => {
        const removed = sessions.filter((s) =>
          where.id.in.includes(s.artifactId)
        );
        sessions = sessions.filter((s) => !where.id.in.includes(s.artifactId));
        // `SessionTranscript.sessionDetailId` is `onDelete: SetNull`.
        for (const row of transcripts) {
          if (removed.some((s) => s.artifactId === row.sessionDetailId)) {
            row.sessionDetailId = null;
          }
        }
        return Promise.resolve({ count: removed.length });
      }),
    },
    sessionTranscript: {
      findMany: vi.fn(({ where }: { where: TranscriptWhere }) =>
        Promise.resolve(transcripts.filter((row) => matches(row, where)))
      ),
      deleteMany: vi.fn(({ where }: { where: TranscriptWhere }) => {
        const before = transcripts.length;
        transcripts = transcripts.filter((row) => !matches(row, where));
        return Promise.resolve({ count: before - transcripts.length });
      }),
    },
  };
  return { db, remaining: () => transcripts };
}

const SWEEPS = [
  {
    name: "purgeExpiredSessionsBatch",
    run: (db: unknown) =>
      purgeExpiredSessionsBatch(db as never, new Date(), 10),
  },
  {
    name: "purgePhantomSessionsBatch",
    run: (db: unknown) =>
      purgePhantomSessionsBatch(db as never, new Date(), null, 10),
  },
] as const;

describe.each(SWEEPS)("$name — transcript reclaim (ISS-10182)", ({ run }) => {
  it("reclaims a RAW transcript row linked to a PROJECTED session", async () => {
    const { db, remaining } = fakeDb(
      { artifactId: "a1", externalSessionId: PROJECTED_SESSION_ID },
      [transcript({})]
    );

    const result = await run(db);

    expect(result.transcriptKeys).toEqual(["transcripts/a1/raw"]);
    expect(remaining()).toEqual([]);
  });

  it("leaves another session's linked transcript alone", async () => {
    const { db, remaining } = fakeDb(
      { artifactId: "a1", externalSessionId: PROJECTED_SESSION_ID },
      [
        transcript({}),
        transcript({
          id: "t-other",
          externalSessionId: "other",
          sessionDetailId: "a2",
          objectStorageKey: "transcripts/a2/main",
        }),
      ]
    );

    const result = await run(db);

    expect(result.transcriptKeys).toEqual(["transcripts/a1/raw"]);
    expect(remaining().map((row) => row.id)).toEqual(["t-other"]);
  });

  it("still reclaims an unlinked transcript by identity", async () => {
    const { db } = fakeDb(
      { artifactId: "a1", externalSessionId: PROJECTED_SESSION_ID },
      [
        transcript({
          externalSessionId: PROJECTED_SESSION_ID,
          sessionDetailId: null,
          objectStorageKey: "transcripts/a1/projected",
        }),
      ]
    );

    const result = await run(db);

    expect(result.transcriptKeys).toEqual(["transcripts/a1/projected"]);
  });

  it("pays no link read for a session stored under its raw identity", async () => {
    const { db } = fakeDb({ artifactId: "a1", externalSessionId: "s1" }, [
      transcript({ externalSessionId: "s1" }),
    ]);

    const result = await run(db);

    expect(result.transcriptKeys).toEqual(["transcripts/a1/raw"]);
    expect(db.sessionTranscript.findMany).toHaveBeenCalledTimes(1);
  });
});

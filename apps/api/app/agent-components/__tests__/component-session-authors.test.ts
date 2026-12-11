import { SourceOccurrenceType } from "@repo/database";
import { describe, expect, it } from "vitest";
import { GITHUB_SHADOW_CLERK_PREFIX } from "@/app/comments/github-shadow-identity";
import { AUTHORED_REVISION_SOURCE } from "../authored-revision-source";
import { resolveSessionAuthorsByDefinitionHash } from "../component-session-authors";

const ORG = "org-1";
const OTHER_ORG = "org-2";
const HASH = "a".repeat(64);
const OTHER_HASH = "b".repeat(64);

type UserRow = {
  id: string;
  organizationId: string;
  clerkId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
};
type SessionRow = {
  artifactId: string;
  organizationId: string;
  createdById: string | null;
};
type WriteRow = {
  id: string;
  organizationId: string;
  sessionId: string;
  definitionHash: string;
  writtenAt: Date | null;
  createdAt: Date;
};
type RecordRow = {
  organizationId: string;
  definitionHash: string;
  firstSeenAt: Date | null;
  createdAt: Date;
  source?: string;
  occurrenceType?: SourceOccurrenceType;
  repoFullName?: string | null;
  repoCommit?: string | null;
};
type CommitRow = {
  organizationId: string;
  repositoryFullName: string;
  sha: string;
  committedAt: Date | null;
};
type DefinitionVersionWhere = {
  organizationId?: string;
  definitionHash?: { in: string[] };
};
type WriteWhere = {
  organizationId?: string;
  id?: { in: string[] };
  definitionHash?: { in: string[] };
  session?: { organizationId?: string; artifact?: { organizationId?: string } };
};
type RecordWhere = {
  organizationId?: string;
  definitionVersion?: DefinitionVersionWhere;
};
type CommitWhere = {
  organizationId?: string;
  branch?: { organizationId?: string };
  committedAt?: { not: null };
  OR?: { repositoryFullName: string; sha: string }[];
};

const inHashes = (where: DefinitionVersionWhere | undefined, row: RecordRow) =>
  where === undefined ||
  ((where.organizationId === undefined ||
    row.organizationId === where.organizationId) &&
    (where.definitionHash === undefined ||
      where.definitionHash.in.includes(row.definitionHash)));

function makeDb(data: {
  users: UserRow[];
  sessions: SessionRow[];
  writes: WriteRow[];
  versions?: RecordRow[];
  revisions?: RecordRow[];
  occurrences?: RecordRow[];
  commits?: CommitRow[];
}) {
  const userById = new Map(data.users.map((row) => [row.id, row]));
  const sessionById = new Map(
    data.sessions.map((row) => [row.artifactId, row])
  );
  const writeMatches = (row: WriteRow, where: WriteWhere) => {
    const session = sessionById.get(row.sessionId);
    return (
      (where.organizationId === undefined ||
        row.organizationId === where.organizationId) &&
      (where.definitionHash === undefined ||
        where.definitionHash.in.includes(row.definitionHash)) &&
      (where.id === undefined || where.id.in.includes(row.id)) &&
      (where.session === undefined ||
        (session !== undefined &&
          (where.session.organizationId === undefined ||
            session.organizationId === where.session.organizationId) &&
          (where.session.artifact?.organizationId === undefined ||
            session.organizationId === where.session.artifact.organizationId)))
    );
  };
  const recordMatches = (row: RecordRow, where: RecordWhere) =>
    (where.organizationId === undefined ||
      row.organizationId === where.organizationId) &&
    inHashes(where.definitionVersion, row);
  const recordFinder =
    (rows: RecordRow[]) =>
    ({ where }: { where: RecordWhere }) =>
      Promise.resolve(
        rows
          .filter((row) => recordMatches(row, where))
          .map((row) => ({
            ...row,
            definitionVersion: { definitionHash: row.definitionHash },
          }))
      );
  const commitMatches = (row: CommitRow, where: CommitWhere) =>
    (where.organizationId === undefined ||
      row.organizationId === where.organizationId) &&
    (where.branch?.organizationId === undefined ||
      row.organizationId === where.branch.organizationId) &&
    (where.committedAt === undefined || row.committedAt !== null) &&
    (where.OR === undefined ||
      where.OR.some(
        (key) =>
          key.repositoryFullName === row.repositoryFullName &&
          key.sha === row.sha
      ));
  return {
    sessionDefinitionWrite: {
      findMany: ({ where }: { where: WriteWhere }) =>
        Promise.resolve(
          data.writes
            .filter((row) => writeMatches(row, where))
            .map((row) => {
              const session = sessionById.get(row.sessionId);
              const owner = session?.createdById
                ? userById.get(session.createdById)
                : undefined;
              return {
                id: row.id,
                definitionHash: row.definitionHash,
                writtenAt: row.writtenAt,
                createdAt: row.createdAt,
                session: { artifact: { createdBy: owner ?? null } },
              };
            })
        ),
    },
    definitionVersion: {
      findMany: ({ where }: { where: DefinitionVersionWhere }) =>
        Promise.resolve(
          (data.versions ?? []).filter((row) => inHashes(where, row))
        ),
    },
    agentComponentVersion: { findMany: recordFinder(data.revisions ?? []) },
    sourceOccurrence: { findMany: recordFinder(data.occurrences ?? []) },
    commitDetail: {
      findMany: ({ where }: { where: CommitWhere }) =>
        Promise.resolve(
          (data.commits ?? []).filter((row) => commitMatches(row, where))
        ),
    },
  } as unknown as Parameters<typeof resolveSessionAuthorsByDefinitionHash>[0];
}

function user(id: string, overrides: Partial<UserRow> = {}): UserRow {
  return {
    id,
    organizationId: ORG,
    clerkId: `clerk_${id}`,
    email: `${id}@example.test`,
    firstName: id,
    lastName: null,
    ...overrides,
  };
}

function session(
  artifactId: string,
  createdById: string | null,
  organizationId = ORG
): SessionRow {
  return { artifactId, organizationId, createdById };
}

function write(
  id: string,
  sessionId: string,
  createdAt: string,
  overrides: Partial<WriteRow> = {}
): WriteRow {
  return {
    id,
    organizationId: ORG,
    sessionId,
    definitionHash: HASH,
    writtenAt: null,
    createdAt: new Date(createdAt),
    ...overrides,
  };
}

function record(at: string, overrides: Partial<RecordRow> = {}): RecordRow {
  return {
    organizationId: ORG,
    definitionHash: HASH,
    firstSeenAt: new Date(at),
    createdAt: new Date(at),
    ...overrides,
  };
}

function canvasSave(createdAt: string): RecordRow {
  return record(createdAt, {
    source: AUTHORED_REVISION_SOURCE,
    firstSeenAt: null,
  });
}

function commitOccurrence(createdAt: string): RecordRow {
  return record(createdAt, {
    occurrenceType: SourceOccurrenceType.repository,
    repoFullName: "acme/skills",
    repoCommit: "c0ffee",
  });
}

function commit(committedAt: string | null): CommitRow {
  return {
    organizationId: ORG,
    repositoryFullName: "acme/skills",
    sha: "c0ffee",
    committedAt: committedAt === null ? null : new Date(committedAt),
  };
}

const keysOf = async (db: ReturnType<typeof makeDb>, hash = HASH) =>
  (await resolveSessionAuthorsByDefinitionHash(db, ORG, [hash]))
    .get(hash)
    ?.map((author) => author.key);

describe("resolveSessionAuthorsByDefinitionHash", () => {
  it("names the owner of the session that first wrote the exact hash", async () => {
    const db = makeDb({
      users: [user("u-1")],
      sessions: [session("s-1", "u-1")],
      writes: [write("w-1", "s-1", "2026-11-17T10:00:00Z")],
    });

    const byHash = await resolveSessionAuthorsByDefinitionHash(db, ORG, [HASH]);

    expect(byHash.get(HASH)).toEqual([
      {
        key: "closedloop:u-1",
        name: "u-1",
        evidenceAt: new Date("2026-11-17T10:00:00Z"),
      },
    ]);
  });

  it("names nobody for a revision whose hash no session wrote", async () => {
    const db = makeDb({
      users: [user("u-1")],
      sessions: [session("s-1", "u-1")],
      writes: [
        write("w-1", "s-1", "2026-11-17T10:00:00Z", {
          definitionHash: OTHER_HASH,
        }),
      ],
    });

    expect(await keysOf(db)).toBeUndefined();
  });

  it("a later verbatim copy by another user is not an author; the first writer is", async () => {
    const db = makeDb({
      users: [user("u-1"), user("u-2")],
      sessions: [session("s-copy", "u-2"), session("s-first", "u-1")],
      writes: [
        write("w-copy", "s-copy", "2026-11-17T12:00:00Z"),
        write("w-first", "s-first", "2026-11-17T09:00:00Z"),
      ],
    });

    expect(await keysOf(db)).toEqual(["closedloop:u-1"]);
  });

  it("breaks a same-instant tie between two writes by row id", async () => {
    const db = makeDb({
      users: [user("u-1"), user("u-2")],
      sessions: [session("s-1", "u-1"), session("s-2", "u-2")],
      writes: [
        write("w-2", "s-2", "2026-11-17T09:00:00Z"),
        write("w-1", "s-1", "2026-11-17T09:00:00Z"),
      ],
    });

    expect(await keysOf(db)).toEqual(["closedloop:u-1"]);
  });

  it("a session write after a canvas save of the same content is not an author", async () => {
    const db = makeDb({
      users: [user("u-1")],
      sessions: [session("s-1", "u-1")],
      writes: [write("w-1", "s-1", "2026-11-17T10:00:00Z")],
      revisions: [canvasSave("2026-11-17T09:00:00Z")],
    });

    expect(await keysOf(db)).toBeUndefined();
  });

  it("a session write after a repository commit of the same content is not an author", async () => {
    const db = makeDb({
      users: [user("u-1")],
      sessions: [session("s-1", "u-1")],
      writes: [write("w-1", "s-1", "2026-11-17T10:00:00Z")],
      occurrences: [commitOccurrence("2026-11-17T09:00:00Z")],
    });

    expect(await keysOf(db)).toBeUndefined();
  });

  it("a session write before the canvas save and the commit stays the author", async () => {
    const db = makeDb({
      users: [user("u-1")],
      sessions: [session("s-1", "u-1")],
      writes: [write("w-1", "s-1", "2026-11-17T08:00:00Z")],
      revisions: [canvasSave("2026-11-17T09:00:00Z")],
      occurrences: [commitOccurrence("2026-11-17T09:30:00Z")],
    });

    expect(await keysOf(db)).toEqual(["closedloop:u-1"]);
  });

  it("ignores another org's canvas saves and commits of the same hash", async () => {
    const db = makeDb({
      users: [user("u-1")],
      sessions: [session("s-1", "u-1")],
      writes: [write("w-1", "s-1", "2026-11-17T10:00:00Z")],
      revisions: [
        { ...canvasSave("2026-11-17T09:00:00Z"), organizationId: OTHER_ORG },
      ],
      occurrences: [
        {
          ...commitOccurrence("2026-11-17T09:00:00Z"),
          organizationId: OTHER_ORG,
        },
      ],
    });

    expect(await keysOf(db)).toEqual(["closedloop:u-1"]);
  });

  it("an unowned or shadow-owned first writer names nobody and still makes a later write a copy", async () => {
    for (const firstOwner of [null, "u-shadow"]) {
      const db = makeDb({
        users: [
          user("u-2"),
          user("u-shadow", { clerkId: `${GITHUB_SHADOW_CLERK_PREFIX}12345` }),
        ],
        sessions: [session("s-first", firstOwner), session("s-copy", "u-2")],
        writes: [
          write("w-first", "s-first", "2026-11-17T09:00:00Z"),
          write("w-copy", "s-copy", "2026-11-17T10:00:00Z"),
        ],
      });

      expect(await keysOf(db)).toBeUndefined();
    }
  });

  it("never reads another org's writes, and never names an owner from another org", async () => {
    const db = makeDb({
      users: [user("u-1"), user("u-other", { organizationId: OTHER_ORG })],
      sessions: [
        session("s-other-org", "u-1", OTHER_ORG),
        session("s-foreign-owner", "u-other"),
      ],
      writes: [
        write("w-other", "s-other-org", "2026-11-17T08:00:00Z", {
          organizationId: OTHER_ORG,
        }),
        write("w-foreign", "s-foreign-owner", "2026-11-17T10:00:00Z"),
      ],
    });

    expect(await keysOf(db)).toBeUndefined();
  });
  it("a late-synced session that wrote first, by its recorded time, beats a later commit", async () => {
    const db = makeDb({
      users: [user("u-1")],
      sessions: [session("s-1", "u-1")],
      writes: [
        write("w-1", "s-1", "2026-11-20T00:00:00Z", {
          writtenAt: new Date("2026-11-10T00:00:00Z"),
        }),
      ],
      versions: [record("2026-11-13T00:00:00Z")],
      occurrences: [commitOccurrence("2026-11-13T00:00:00Z")],
      commits: [commit("2026-11-12T00:00:00Z")],
    });

    expect(
      (await resolveSessionAuthorsByDefinitionHash(db, ORG, [HASH])).get(HASH)
    ).toEqual([
      {
        key: "closedloop:u-1",
        name: "u-1",
        evidenceAt: new Date("2026-11-10T00:00:00Z"),
      },
    ]);
  });

  it("orders a git commit by its commit time, not when the occurrence was recorded", async () => {
    const db = makeDb({
      users: [user("u-1")],
      sessions: [session("s-1", "u-1")],
      writes: [
        write("w-1", "s-1", "2026-11-20T00:00:00Z", {
          writtenAt: new Date("2026-11-12T00:00:00Z"),
        }),
      ],
      occurrences: [commitOccurrence("2026-11-13T00:00:00Z")],
      commits: [commit("2026-11-11T00:00:00Z")],
    });

    expect(await keysOf(db)).toBeUndefined();
  });

  it("falls back to the occurrence's recorded time for a commit with no stored commit time", async () => {
    for (const commits of [[], [commit(null)]]) {
      const db = makeDb({
        users: [user("u-1")],
        sessions: [session("s-1", "u-1")],
        writes: [
          write("w-1", "s-1", "2026-11-20T00:00:00Z", {
            writtenAt: new Date("2026-11-12T00:00:00Z"),
          }),
        ],
        occurrences: [commitOccurrence("2026-11-13T00:00:00Z")],
        commits,
      });

      expect(await keysOf(db)).toEqual(["closedloop:u-1"]);
    }
  });

  it.each([
    ["the definition version", { versions: [record("2026-11-17T09:00:00Z")] }],
    [
      "a scanned revision",
      { revisions: [record("2026-11-17T09:00:00Z", { source: "scan" })] },
    ],
    [
      "a local occurrence",
      {
        occurrences: [
          record("2026-11-17T09:00:00Z", {
            occurrenceType: SourceOccurrenceType.local,
          }),
        ],
      },
    ],
    [
      "a pack occurrence",
      {
        occurrences: [
          record("2026-11-17T09:00:00Z", {
            occurrenceType: SourceOccurrenceType.pack,
          }),
        ],
      },
    ],
  ])(
    "a session whose recorded write is after %s of the same content is not an author",
    async (_label, priorRecords) => {
      const db = makeDb({
        users: [user("u-1")],
        sessions: [session("s-1", "u-1")],
        writes: [
          write("w-1", "s-1", "2026-11-17T08:00:00Z", {
            writtenAt: new Date("2026-11-17T10:00:00Z"),
          }),
        ],
        ...priorRecords,
      });

      expect(await keysOf(db)).toBeUndefined();
    }
  );

  it("judges a scanned revision by its first-seen time, not its row time", async () => {
    const db = makeDb({
      users: [user("u-1")],
      sessions: [session("s-1", "u-1")],
      writes: [write("w-1", "s-1", "2026-11-17T09:00:00Z")],
      revisions: [
        record("2026-11-17T10:00:00Z", {
          source: "scan",
          createdAt: new Date("2026-11-17T08:00:00Z"),
        }),
      ],
    });

    expect(await keysOf(db)).toEqual(["closedloop:u-1"]);
  });

  it("without a recorded time, a write is judged by when the server recorded it", async () => {
    const before = makeDb({
      users: [user("u-1")],
      sessions: [session("s-1", "u-1")],
      writes: [write("w-1", "s-1", "2026-11-17T08:00:00Z")],
      versions: [record("2026-11-17T09:00:00Z")],
    });
    const after = makeDb({
      users: [user("u-1")],
      sessions: [session("s-1", "u-1")],
      writes: [write("w-1", "s-1", "2026-11-17T10:00:00Z")],
      versions: [record("2026-11-17T09:00:00Z")],
    });

    expect(await keysOf(before)).toEqual(["closedloop:u-1"]);
    expect(await keysOf(after)).toBeUndefined();
  });

  it("picks the first writer by recorded time over server arrival", async () => {
    const db = makeDb({
      users: [user("u-1"), user("u-2")],
      sessions: [session("s-early-sync", "u-1"), session("s-late-sync", "u-2")],
      writes: [
        write("w-early", "s-early-sync", "2026-11-17T09:00:00Z", {
          writtenAt: new Date("2026-11-17T08:30:00Z"),
        }),
        write("w-late", "s-late-sync", "2026-11-18T09:00:00Z", {
          writtenAt: new Date("2026-11-17T08:00:00Z"),
        }),
      ],
    });

    expect(await keysOf(db)).toEqual(["closedloop:u-2"]);
  });

  it("ignores another org's records and commits of the same hash", async () => {
    const db = makeDb({
      users: [user("u-1")],
      sessions: [session("s-1", "u-1")],
      writes: [
        write("w-1", "s-1", "2026-11-20T00:00:00Z", {
          writtenAt: new Date("2026-11-12T00:00:00Z"),
        }),
      ],
      versions: [record("2026-11-01T00:00:00Z", { organizationId: OTHER_ORG })],
      occurrences: [commitOccurrence("2026-11-13T00:00:00Z")],
      commits: [
        { ...commit("2026-11-11T00:00:00Z"), organizationId: OTHER_ORG },
      ],
    });

    expect(await keysOf(db)).toEqual(["closedloop:u-1"]);
  });
});

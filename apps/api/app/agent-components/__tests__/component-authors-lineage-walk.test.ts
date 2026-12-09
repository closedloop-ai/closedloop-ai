import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveGitAuthors: vi.fn(),
  resolveCanvasAuthors: vi.fn(() => Promise.resolve(new Map())),
  resolveSessionAuthors: vi.fn(() => Promise.resolve(new Map())),
}));

vi.mock("@repo/database", () => ({ withDb: vi.fn() }));
vi.mock("../component-git-authors", () => ({
  resolveGitAuthorsByDefinitionHash: mocks.resolveGitAuthors,
}));
vi.mock("../component-canvas-authors", () => ({
  resolveCanvasAuthorsByDefinitionHash: mocks.resolveCanvasAuthors,
}));
vi.mock("../component-session-authors", () => ({
  resolveSessionAuthorsByDefinitionHash: mocks.resolveSessionAuthors,
}));

import {
  loadLineageDefinitionHashes,
  resolveDetailAuthors,
} from "../component-authors";

const ORG = "org-1";
const PAGE_SIZE = 3;

type VersionRow = {
  id: string;
  lastSeenAt: Date | null;
  definitionVersion: { definitionHash: string } | null;
};

type VersionFindManyArgs = {
  orderBy: unknown;
  take: number;
  skip?: number;
  cursor?: { id: string };
};

function byIdAsc(a: VersionRow, b: VersionRow): number {
  return a.id.localeCompare(b.id);
}

function byLastSeenDesc(a: VersionRow, b: VersionRow): number {
  const aSeen = a.lastSeenAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  const bSeen = b.lastSeenAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  if (aSeen !== bSeen) {
    return bSeen - aSeen;
  }
  return byIdAsc(a, b);
}

function makeVersionDb(
  rows: VersionRow[],
  mutateAfterPage?: (page: number) => void
) {
  let pages = 0;
  const findMany = vi.fn((args: VersionFindManyArgs) => {
    const onLastSeen = JSON.stringify(args.orderBy).includes("lastSeenAt");
    const ordered = [...rows].sort(onLastSeen ? byLastSeenDesc : byIdAsc);
    let start = 0;
    if (args.cursor) {
      const at = ordered.findIndex((row) => row.id === args.cursor?.id);
      start = at + (args.skip ?? 0);
    }
    const page = ordered.slice(start, start + args.take).map((row) => ({
      id: row.id,
      lastSeenAt: row.lastSeenAt,
      definitionVersion: row.definitionVersion,
    }));
    pages += 1;
    mutateAfterPage?.(pages);
    return Promise.resolve(page);
  });
  const db = {
    agentComponentVersion: { findMany },
  } as unknown as Parameters<typeof loadLineageDefinitionHashes>[0];
  return { db, findMany };
}

function version(
  id: string,
  seenAt: string | null,
  hash: string | null
): VersionRow {
  return {
    id,
    lastSeenAt: seenAt ? new Date(seenAt) : null,
    definitionVersion: hash ? { definitionHash: hash } : null,
  };
}

describe("loadLineageDefinitionHashes", () => {
  it("walks every page on the id key and returns each linked hash once", async () => {
    const rows = [
      version("v1", "2026-01-01T00:00:00Z", "h-old"),
      version("v2", "2026-01-05T00:00:00Z", "h-newest"),
      version("v3", "2026-01-03T00:00:00Z", "h-mid"),
      version("v4", null, "h-never-seen"),
      version("v5", "2026-01-03T00:00:00Z", "h-mid-tie"),
      version("v6", "2026-01-02T00:00:00Z", "h-old"),
      version("v7", "2026-01-04T00:00:00Z", null),
    ];
    const { db, findMany } = makeVersionDb(rows);

    const hashes = await loadLineageDefinitionHashes(
      db,
      ORG,
      "skill",
      "deploy",
      PAGE_SIZE
    );

    expect(findMany).toHaveBeenCalledTimes(3);
    for (const [args] of findMany.mock.calls) {
      expect(args.orderBy).toEqual({ id: "asc" });
      expect(args.take).toBe(PAGE_SIZE);
    }
    expect(findMany.mock.calls[0][0].cursor).toBeUndefined();
    expect(findMany.mock.calls[0][0].skip).toBeUndefined();
    expect(findMany.mock.calls[1][0].cursor).toEqual({ id: "v3" });
    expect(findMany.mock.calls[1][0].skip).toBe(1);
    expect(findMany.mock.calls[2][0].cursor).toEqual({ id: "v6" });
    expect(findMany.mock.calls[2][0].skip).toBe(1);
    expect(hashes).toEqual([
      "h-old",
      "h-newest",
      "h-mid",
      "h-never-seen",
      "h-mid-tie",
    ]);
  });

  it("reaches a row whose lastSeenAt moves past the walk between pages", async () => {
    const rows = [
      version("v1", "2026-01-09T00:00:00Z", "h-1"),
      version("v2", "2026-01-08T00:00:00Z", "h-2"),
      version("v3", "2026-01-07T00:00:00Z", "h-3"),
      version("v4", "2026-01-06T00:00:00Z", "h-4"),
      version("v5", "2026-01-05T00:00:00Z", "h-5"),
    ];
    const { db } = makeVersionDb(rows, (page) => {
      if (page === 1) {
        rows[4].lastSeenAt = new Date("2026-01-10T00:00:00Z");
      }
    });

    const hashes = await loadLineageDefinitionHashes(
      db,
      ORG,
      "skill",
      "deploy",
      PAGE_SIZE
    );

    expect(hashes).toEqual(["h-1", "h-2", "h-3", "h-4", "h-5"]);
  });

  it("issues one statement when the population fits in a page", async () => {
    const { db, findMany } = makeVersionDb([
      version("v1", "2026-01-01T00:00:00Z", "h-1"),
    ]);

    const hashes = await loadLineageDefinitionHashes(
      db,
      ORG,
      "skill",
      "deploy",
      PAGE_SIZE
    );

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].cursor).toBeUndefined();
    expect(hashes).toEqual(["h-1"]);
  });
});

describe("resolveDetailAuthors (ISS-14298)", () => {
  const evidence = new Map([
    [
      "h-1",
      [
        {
          key: "github:2",
          name: "second",
          evidenceAt: new Date("2026-01-02T00:00:00Z"),
        },
      ],
    ],
    [
      "h-2",
      [
        {
          key: "closedloop:u-1",
          name: "first",
          evidenceAt: new Date("2026-01-01T00:00:00Z"),
        },
        {
          key: "github:2",
          name: "second",
          evidenceAt: new Date("2026-01-03T00:00:00Z"),
        },
      ],
    ],
  ]);

  it("unions the lineage's authors by identity, ordered by earliest evidence", async () => {
    mocks.resolveGitAuthors.mockResolvedValue(evidence);
    const { db } = makeVersionDb([
      version("v1", null, "h-1"),
      version("v2", null, "h-2"),
    ]);

    const authors = await resolveDetailAuthors(
      db,
      ORG,
      "skill",
      "deploy",
      PAGE_SIZE
    );

    expect(authors).toEqual(["first", "second"]);
    expect(mocks.resolveGitAuthors).toHaveBeenCalledWith(db, ORG, [
      "h-1",
      "h-2",
    ]);
  });

  it("ranks a canvas author ahead of git evidence, even git evidence recorded earlier", async () => {
    mocks.resolveGitAuthors.mockResolvedValue(evidence);
    mocks.resolveCanvasAuthors.mockResolvedValueOnce(
      new Map([
        [
          "h-2",
          [
            {
              key: "closedloop:u-9",
              name: "canvas later",
              evidenceAt: new Date("2026-02-02T00:00:00Z"),
            },
            {
              key: "closedloop:u-8",
              name: "canvas earlier",
              evidenceAt: new Date("2026-02-01T00:00:00Z"),
            },
          ],
        ],
        [
          "h-1",
          [
            {
              key: "github:2",
              name: "second as canvas",
              evidenceAt: new Date("2026-02-01T00:00:00Z"),
            },
          ],
        ],
      ])
    );
    const { db } = makeVersionDb([
      version("v1", null, "h-1"),
      version("v2", null, "h-2"),
    ]);

    const authors = await resolveDetailAuthors(
      db,
      ORG,
      "skill",
      "deploy",
      PAGE_SIZE
    );

    expect(authors).toEqual([
      "canvas earlier",
      "second as canvas",
      "canvas later",
      "first",
    ]);
    expect(mocks.resolveCanvasAuthors).toHaveBeenCalledWith(db, ORG, [
      "h-1",
      "h-2",
    ]);
  });

  it("ranks a session author with canvas authors by time, ahead of earlier git evidence (ISS-14348)", async () => {
    mocks.resolveGitAuthors.mockResolvedValue(evidence);
    mocks.resolveCanvasAuthors.mockResolvedValueOnce(
      new Map([
        [
          "h-2",
          [
            {
              key: "closedloop:u-8",
              name: "canvas",
              evidenceAt: new Date("2026-02-03T00:00:00Z"),
            },
          ],
        ],
      ])
    );
    mocks.resolveSessionAuthors.mockResolvedValueOnce(
      new Map([
        [
          "h-1",
          [
            {
              key: "closedloop:u-7",
              name: "session",
              evidenceAt: new Date("2026-02-02T00:00:00Z"),
            },
            {
              key: "github:2",
              name: "second as session",
              evidenceAt: new Date("2026-02-05T00:00:00Z"),
            },
          ],
        ],
        [
          "h-2",
          [
            {
              key: "closedloop:u-6",
              name: "session tie",
              evidenceAt: new Date("2026-02-03T00:00:00Z"),
            },
          ],
        ],
      ])
    );
    const { db } = makeVersionDb([
      version("v1", null, "h-1"),
      version("v2", null, "h-2"),
    ]);

    const authors = await resolveDetailAuthors(
      db,
      ORG,
      "skill",
      "deploy",
      PAGE_SIZE
    );

    expect(authors).toEqual([
      "session",
      "session tie",
      "canvas",
      "second as session",
      "first",
    ]);
    expect(mocks.resolveSessionAuthors).toHaveBeenCalledWith(db, ORG, [
      "h-1",
      "h-2",
    ]);
  });
});

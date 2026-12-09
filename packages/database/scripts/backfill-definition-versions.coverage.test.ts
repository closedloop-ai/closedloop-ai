import { describe, expect, it, vi } from "vitest";
import {
  type BackfillClient,
  type CoarseVersionRow,
  runBackfill,
  type UsageRow,
} from "./backfill-definition-versions";

type CoarseRow = CoarseVersionRow;

type UsageRecord = {
  id: string;
  organizationId: string;
  componentKind: string;
  componentKey: string;
  componentVersionHash: string | null;
  definitionVersionId: string | null;
};

function makeFakeClient(seed: { coarse: CoarseRow[]; usage: UsageRecord[] }): {
  client: BackfillClient;
  coarse: CoarseRow[];
  usage: UsageRecord[];
  versions: { id: string; organizationId: string; definitionHash: string }[];
} {
  const coarse = seed.coarse.map((r) => ({ ...r }));
  const usage = seed.usage.map((r) => ({ ...r }));
  const versions: {
    id: string;
    organizationId: string;
    definitionHash: string;
  }[] = [];
  let versionSeq = 0;

  function pageById<T extends { id: string }>(
    rows: T[],
    args: { take?: number; cursor?: { id: string }; skip?: number }
  ): T[] {
    const sorted = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
    let start = 0;
    if (args.cursor) {
      const idx = sorted.findIndex((r) => r.id === args.cursor?.id);
      start = idx === -1 ? sorted.length : idx + (args.skip ?? 0);
    }
    return sorted.slice(start, start + (args.take ?? sorted.length));
  }

  const client: BackfillClient = {
    agentComponentVersion: {
      findMany: (args) => {
        const where = (args.where ?? {}) as Record<string, unknown>;
        if ("contentHash" in where || "componentKey" in where) {
          const matches = coarse.filter((r) => {
            if (
              "organizationId" in where &&
              r.organizationId !== where.organizationId
            ) {
              return false;
            }
            if ("contentHash" in where && r.contentHash !== where.contentHash) {
              return false;
            }
            if (
              "definitionVersionId" in where &&
              r.definitionVersionId === null
            ) {
              return false;
            }
            return true;
          });
          return Promise.resolve(
            matches.slice(0, args.take ?? matches.length) as CoarseVersionRow[]
          );
        }
        return Promise.resolve(pageById(coarse, args) as CoarseVersionRow[]);
      },
      updateMany: (args) => {
        const where = args.where as Record<string, unknown>;
        const data = args.data as { definitionVersionId: string };
        let count = 0;
        for (const row of coarse) {
          if (
            row.organizationId === where.organizationId &&
            row.componentKind === where.componentKind &&
            row.contentHash === where.contentHash &&
            row.definitionVersionId === null
          ) {
            row.definitionVersionId = data.definitionVersionId;
            count += 1;
          }
        }
        return Promise.resolve({ count });
      },
    },
    definitionVersion: {
      upsert: (args) => {
        const key = (
          args.where as {
            organizationId_definitionHash: {
              organizationId: string;
              definitionHash: string;
            };
          }
        ).organizationId_definitionHash;
        const existing = versions.find(
          (v) =>
            v.organizationId === key.organizationId &&
            v.definitionHash === key.definitionHash
        );
        if (existing) {
          return Promise.resolve({ id: existing.id });
        }
        const create = args.create as {
          organizationId: string;
          definitionHash: string;
        };
        versionSeq += 1;
        const id = `ver-${versionSeq}`;
        versions.push({
          id,
          organizationId: create.organizationId,
          definitionHash: create.definitionHash,
        });
        return Promise.resolve({ id });
      },
    },
    sourceOccurrence: {
      findFirst: () => Promise.resolve(null),
      create: () => Promise.resolve({ id: "occ-1" }),
      update: (args) => Promise.resolve({ id: args.where.id }),
    },
    agentComponentSessionUsage: {
      findMany: (args) => {
        const where = (args.where ?? {}) as Record<string, unknown>;
        const sortedAll = [...usage].sort((a, b) => (a.id < b.id ? -1 : 1));
        let start = 0;
        if (args.cursor) {
          const idx = sortedAll.findIndex((u) => u.id === args.cursor?.id);
          start = idx === -1 ? sortedAll.length : idx + (args.skip ?? 0);
        }
        const eligible = sortedAll.slice(start).filter((u) => {
          if (
            "componentVersionHash" in where &&
            u.componentVersionHash === null
          ) {
            return false;
          }
          if (
            "definitionVersionId" in where &&
            u.definitionVersionId !== null
          ) {
            return false;
          }
          return true;
        });
        const page = eligible.slice(0, args.take ?? eligible.length);
        const rows: UsageRow[] = page.map((u) => ({
          id: u.id,
          componentKind: u.componentKind,
          componentKey: u.componentKey,
          componentVersionHash: u.componentVersionHash,
          definitionVersionId: u.definitionVersionId,
          session: { artifact: { organizationId: u.organizationId } },
        }));
        return Promise.resolve(rows);
      },
      updateMany: (args) => {
        const where = args.where as { id: string; definitionVersionId: null };
        const data = args.data as { definitionVersionId: string };
        const hit = usage.find(
          (u) => u.id === where.id && u.definitionVersionId === null
        );
        if (!hit) {
          return Promise.resolve({ count: 0 });
        }
        hit.definitionVersionId = data.definitionVersionId;
        return Promise.resolve({ count: 1 });
      },
    },
  };

  return { client, coarse, usage, versions };
}

function coarseRow(over: Partial<CoarseRow> & { id: string }): CoarseRow {
  return {
    organizationId: "org-a",
    componentKind: "agent",
    componentKey: "reviewer",
    source: "local",
    contentHash: "hash-default",
    content: "content",
    format: null,
    definitionVersionId: null,
    ...over,
  };
}

function usageRow(over: Partial<UsageRecord> & { id: string }): UsageRecord {
  return {
    organizationId: "org-a",
    componentKind: "agent",
    componentKey: "reviewer",
    componentVersionHash: "hash-default",
    definitionVersionId: null,
    ...over,
  };
}

describe("runBackfill — coverage recovery", () => {
  it("mints and links nothing when both scans start empty", async () => {
    const { client, versions } = makeFakeClient({ coarse: [], usage: [] });

    const counts = await runBackfill(client, { log: () => {} });

    expect(versions).toHaveLength(0);
    expect(counts).toEqual({
      contentGroupsScanned: 0,
      versionsUpserted: 0,
      occurrencesCreated: 0,
      coarseRowsLinked: 0,
      usageRowsLinked: 0,
      usageRowsUnresolved: 0,
    });
  });

  it("pages both scans across multiple full pages and dedupes a repeated content group within one scan", async () => {
    const sharedContent = "shared body";
    const { client, versions } = makeFakeClient({
      coarse: [
        coarseRow({
          id: "cv-1",
          contentHash: "hash-shared",
          content: sharedContent,
        }),
        coarseRow({
          id: "cv-2",
          contentHash: "hash-shared",
          content: sharedContent,
        }),
        coarseRow({ id: "cv-3", contentHash: "hash-other", content: "other" }),
      ],
      usage: [
        usageRow({ id: "u-1", componentVersionHash: "hash-shared" }),
        usageRow({ id: "u-2", componentVersionHash: "hash-other" }),
      ],
    });

    const counts = await runBackfill(client, { pageSize: 1, log: () => {} });

    expect(versions).toHaveLength(2);
    expect(counts.contentGroupsScanned).toBe(2);
    expect(counts.versionsUpserted).toBe(2);
    expect(counts.coarseRowsLinked).toBe(3);
    expect(counts.usageRowsLinked).toBe(2);
    expect(counts.usageRowsUnresolved).toBe(0);
  });

  it("leaves a usage row unresolved when its componentVersionHash is null", async () => {
    const nullHashUsage: UsageRow = {
      id: "u-null-hash",
      componentKind: "agent",
      componentKey: "reviewer",
      componentVersionHash: null,
      definitionVersionId: null,
      session: { artifact: { organizationId: "org-a" } },
    };
    const client: BackfillClient = {
      agentComponentVersion: {
        findMany: () => Promise.resolve([]),
        updateMany: () => Promise.resolve({ count: 0 }),
      },
      definitionVersion: {
        upsert: () => Promise.resolve({ id: "ver-unused" }),
      },
      sourceOccurrence: {
        findFirst: () => Promise.resolve(null),
        create: () => Promise.resolve({ id: "occ-unused" }),
        update: (args) => Promise.resolve({ id: args.where.id }),
      },
      agentComponentSessionUsage: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([nullHashUsage])
          .mockResolvedValueOnce([]),
        updateMany: () => Promise.resolve({ count: 0 }),
      },
    };

    const counts = await runBackfill(client, { log: () => {} });

    expect(counts.usageRowsUnresolved).toBe(1);
    expect(counts.usageRowsLinked).toBe(0);
  });

  it("defaults to console.info when no log sink is provided", async () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const { client } = makeFakeClient({ coarse: [], usage: [] });

      await runBackfill(client);

      expect(infoSpy).toHaveBeenCalledWith(
        expect.stringContaining("[backfill-definition-versions] done:")
      );
    } finally {
      infoSpy.mockRestore();
    }
  });
});

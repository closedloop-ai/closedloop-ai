import { describe, expect, it } from "vitest";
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

type VersionRow = {
  id: string;
  organizationId: string;
  definitionHash: string;
  componentKind: string;
};

type OccurrenceRow = {
  id: string;
  organizationId: string;
  definitionVersionId: string;
  occurrenceType: string;
  computeTargetId: string | null;
  lastSeenAt: Date;
};

function makeFakeClient(seed: { coarse: CoarseRow[]; usage: UsageRecord[] }): {
  client: BackfillClient;
  coarse: CoarseRow[];
  usage: UsageRecord[];
  versions: VersionRow[];
  occurrences: OccurrenceRow[];
} {
  const coarse = seed.coarse.map((r) => ({ ...r }));
  const usage = seed.usage.map((r) => ({ ...r }));
  const versions: VersionRow[] = [];
  const occurrences: OccurrenceRow[] = [];
  let versionSeq = 0;
  let occurrenceSeq = 0;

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
            if (
              "componentKind" in where &&
              r.componentKind !== where.componentKind
            ) {
              return false;
            }
            if (
              "componentKey" in where &&
              r.componentKey !== where.componentKey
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
          const take = args.take ?? matches.length;
          return Promise.resolve(matches.slice(0, take) as CoarseVersionRow[]);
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
          componentKind: string;
        };
        versionSeq += 1;
        const id = `ver-${versionSeq}`;
        versions.push({
          id,
          organizationId: create.organizationId,
          definitionHash: create.definitionHash,
          componentKind: create.componentKind,
        });
        return Promise.resolve({ id });
      },
    },
    sourceOccurrence: {
      findFirst: (args) => {
        const where = args.where as {
          organizationId: string;
          definitionVersionId: string;
        };
        const hit = occurrences.find(
          (o) =>
            o.organizationId === where.organizationId &&
            o.definitionVersionId === where.definitionVersionId
        );
        return Promise.resolve(hit ? { id: hit.id } : null);
      },
      create: (args) => {
        const data = args.data as {
          organizationId: string;
          definitionVersionId: string;
          occurrenceType: string;
          computeTargetId: string | null;
          lastSeenAt: Date;
        };
        occurrenceSeq += 1;
        const id = `occ-${occurrenceSeq}`;
        occurrences.push({
          id,
          organizationId: data.organizationId,
          definitionVersionId: data.definitionVersionId,
          occurrenceType: data.occurrenceType,
          computeTargetId: data.computeTargetId,
          lastSeenAt: data.lastSeenAt,
        });
        return Promise.resolve({ id });
      },
      update: (args) => {
        const hit = occurrences.find((o) => o.id === args.where.id);
        if (hit) {
          hit.lastSeenAt = (args.data as { lastSeenAt: Date }).lastSeenAt;
        }
        return Promise.resolve({ id: args.where.id });
      },
    },
    agentComponentSessionUsage: {
      findMany: (args) => {
        const where = (args.where ?? {}) as Record<string, unknown>;
        const eligible = usage.filter((u) => {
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
        const page = pageById(eligible, args);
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
        const where = args.where as {
          id: string;
          definitionVersionId: null;
        };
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

  return { client, coarse, usage, versions, occurrences };
}

const SHARED_CONTENT = "You are a careful reviewer.\nBe concise.\n";
const SHARED_HASH = "sha256:identical-across-orgs";

function coarseRow(over: Partial<CoarseRow> & { id: string }): CoarseRow {
  return {
    organizationId: "org-a",
    componentKind: "agent",
    componentKey: "reviewer",
    source: "local",
    contentHash: SHARED_HASH,
    content: SHARED_CONTENT,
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
    componentVersionHash: SHARED_HASH,
    definitionVersionId: null,
    ...over,
  };
}

describe("runBackfill — org-scoped conservative definition-version backfill", () => {
  it("keeps Phase-2 usage links org-isolated when two orgs share identical content + hash", async () => {
    const { client, usage, versions } = makeFakeClient({
      coarse: [
        coarseRow({ id: "cv-a", organizationId: "org-a" }),
        coarseRow({ id: "cv-b", organizationId: "org-b" }),
      ],
      usage: [
        usageRow({ id: "u-a", organizationId: "org-a" }),
        usageRow({ id: "u-b", organizationId: "org-b" }),
      ],
    });

    const counts = await runBackfill(client, { log: () => {} });

    expect(versions).toHaveLength(2);
    const verA = versions.find((v) => v.organizationId === "org-a");
    const verB = versions.find((v) => v.organizationId === "org-b");
    expect(verA).toBeDefined();
    expect(verB).toBeDefined();
    expect(verA?.id).not.toBe(verB?.id);

    const usageA = usage.find((u) => u.id === "u-a");
    const usageB = usage.find((u) => u.id === "u-b");

    expect(usageA?.definitionVersionId).toBe(verA?.id);
    expect(usageB?.definitionVersionId).toBe(verB?.id);
    expect(usageA?.definitionVersionId).not.toBe(verB?.id);
    expect(usageB?.definitionVersionId).not.toBe(verA?.id);

    expect(counts.usageRowsLinked).toBe(2);
    expect(counts.usageRowsUnresolved).toBe(0);
  });

  it("never links a usage row to a version that exists ONLY in another org", async () => {
    const { client, usage, versions } = makeFakeClient({
      coarse: [coarseRow({ id: "cv-b", organizationId: "org-b" })],
      usage: [
        usageRow({ id: "u-a", organizationId: "org-a" }),
        usageRow({ id: "u-b", organizationId: "org-b" }),
      ],
    });

    const counts = await runBackfill(client, { log: () => {} });

    expect(versions).toHaveLength(1);
    const verB = versions[0];
    expect(verB.organizationId).toBe("org-b");

    const usageA = usage.find((u) => u.id === "u-a");
    const usageB = usage.find((u) => u.id === "u-b");

    expect(usageA?.definitionVersionId).toBeNull();
    expect(usageB?.definitionVersionId).toBe(verB.id);

    expect(counts.usageRowsLinked).toBe(1);
    expect(counts.usageRowsUnresolved).toBe(1);
  });

  it("is conservative: empty-content coarse rows mint nothing and their usage stays unresolved", async () => {
    const { client, usage, versions, coarse } = makeFakeClient({
      coarse: [coarseRow({ id: "cv-empty", content: "" })],
      usage: [usageRow({ id: "u-empty" })],
    });

    const counts = await runBackfill(client, { log: () => {} });

    expect(versions).toHaveLength(0);
    expect(coarse[0].definitionVersionId).toBeNull();
    expect(usage[0].definitionVersionId).toBeNull();
    expect(counts.versionsUpserted).toBe(0);
    expect(counts.coarseRowsLinked).toBe(0);
    expect(counts.usageRowsLinked).toBe(0);
    expect(counts.usageRowsUnresolved).toBe(1);
  });

  it("is idempotent: a second run over already-stamped state touches zero rows", async () => {
    const fake = makeFakeClient({
      coarse: [
        coarseRow({ id: "cv-a", organizationId: "org-a" }),
        coarseRow({ id: "cv-b", organizationId: "org-b" }),
      ],
      usage: [
        usageRow({ id: "u-a", organizationId: "org-a" }),
        usageRow({ id: "u-b", organizationId: "org-b" }),
      ],
    });

    const first = await runBackfill(fake.client, { log: () => {} });
    expect(first.coarseRowsLinked).toBe(2);
    expect(first.usageRowsLinked).toBe(2);

    const second = await runBackfill(fake.client, { log: () => {} });
    expect(second.occurrencesCreated).toBe(0);
    expect(second.coarseRowsLinked).toBe(0);
    expect(second.usageRowsLinked).toBe(0);
    expect(second.usageRowsUnresolved).toBe(0);
    expect(fake.versions).toHaveLength(2);
    expect(fake.occurrences).toHaveLength(2);
  });
});

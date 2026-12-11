import { sha256Hex } from "@repo/api/src/definition-fingerprint";
import type { TransactionClient } from "@repo/database";
import { NormalizedDefinitionKind } from "@repo/lib/harness/types";
import { z } from "zod";
import { isTwinReferenced } from "@/app/agent-components/twin-revision-sweep/twin-references";
import {
  isTwinAt,
  type TwinRevisionRow,
  twinTargetsOf,
} from "@/app/agent-components/twin-revision-sweep/twin-revisions";
import { mapWithDbConcurrency } from "@/lib/db-fanout";

type IncomingVariantRow = Omit<TwinRevisionRow, "id"> & {
  usageScopeHash: string | null;
};

export async function withoutBodyTwinVariants<T extends IncomingVariantRow>(
  db: TransactionClient,
  rows: readonly T[],
  primaryRows: readonly Omit<TwinRevisionRow, "id">[]
): Promise<T[]> {
  const candidatesByKey = new Map<string, T[]>();
  for (const row of rows) {
    if (
      snapshotKinds.has(row.componentKind) &&
      digestSchema.safeParse(row.contentHash).success &&
      sha256Hex(row.content) !== row.contentHash
    ) {
      const key = revisionKey(row);
      candidatesByKey.set(key, [...(candidatesByKey.get(key) ?? []), row]);
    }
  }
  const candidates = [...candidatesByKey.values()].flat();
  if (candidates.length === 0) {
    return [...rows];
  }
  const proofs = new Map<T, Set<string>>();
  const collect = (siblings: readonly Omit<TwinRevisionRow, "id">[]) => {
    for (const sibling of siblings) {
      for (const target of twinTargetsOf(sibling)) {
        for (const candidate of candidatesByKey.get(revisionKey(target)) ??
          []) {
          if (isTwinAt(candidate, target)) {
            const shared = proofs.get(candidate) ?? new Set<string>();
            shared.add(target.revisionUsageHash);
            proofs.set(candidate, shared);
          }
        }
      }
    }
  };
  collect(rows);
  collect(primaryRows);
  const open = await withoutStoredRevisions(
    db,
    candidates.filter((row) => !proofs.has(row))
  );
  await collectStoredProof(db, open, (page) => {
    collect(page);
    return open.filter((row) => !proofs.has(row));
  });
  const omitted = new Set<T>();
  await mapWithDbConcurrency([...proofs], async ([candidate, sharedHashes]) => {
    const referenced = await isTwinReferenced(db, {
      twin: {
        ...candidate,
        definitionVersionId: null,
        definitionVersion: null,
      },
      sharedHashes,
    });
    if (!referenced) {
      omitted.add(candidate);
    }
  });
  return rows.filter((row) => !omitted.has(row));
}

async function withoutStoredRevisions<T extends IncomingVariantRow>(
  db: TransactionClient,
  candidates: readonly T[]
): Promise<T[]> {
  if (candidates.length === 0) {
    return [];
  }
  const stored = await db.agentComponentVersion.findMany({
    where: {
      OR: candidates.map((row) => ({
        ...familyWhere(row),
        contentHash: row.contentHash,
      })),
    },
    select: {
      organizationId: true,
      componentKind: true,
      componentKey: true,
      source: true,
      contentHash: true,
    },
  });
  const storedKeys = new Set(stored.map(revisionKey));
  return candidates.filter((row) => !storedKeys.has(revisionKey(row)));
}

async function collectStoredProof(
  db: TransactionClient,
  open: readonly IncomingVariantRow[],
  onPage: (
    page: readonly Omit<TwinRevisionRow, "id">[]
  ) => readonly IncomingVariantRow[]
): Promise<void> {
  let unproven = open;
  let cursor: string | undefined;
  while (unproven.length > 0) {
    const families = [
      ...new Map(
        unproven.map((row) => {
          const family = familyWhere(row);
          return [JSON.stringify(family), family] as const;
        })
      ).values(),
    ];
    const page = await db.agentComponentVersion.findMany({
      where: {
        OR: families,
        ...(cursor === undefined ? {} : { id: { gt: cursor } }),
      },
      select: {
        id: true,
        organizationId: true,
        componentKind: true,
        componentKey: true,
        source: true,
        contentHash: true,
        content: true,
      },
      orderBy: { id: "asc" },
      take: STORED_REVISION_PAGE_SIZE,
    });
    unproven = onPage(page);
    const last = page.at(-1);
    if (!last || page.length < STORED_REVISION_PAGE_SIZE) {
      return;
    }
    cursor = last.id;
  }
}

function familyWhere(
  row: Omit<TwinRevisionRow, "id" | "content" | "contentHash">
) {
  return {
    organizationId: row.organizationId,
    componentKind: row.componentKind,
    componentKey: row.componentKey,
    source: row.source,
  };
}

function revisionKey(row: Omit<TwinRevisionRow, "id" | "content">): string {
  return JSON.stringify([
    row.organizationId,
    row.componentKind,
    row.componentKey,
    row.source,
    row.contentHash,
  ]);
}

const snapshotKinds: ReadonlySet<string> = new Set(
  Object.values(NormalizedDefinitionKind)
);
const STORED_REVISION_PAGE_SIZE = 100;
const digestSchema = z.hash("sha256");

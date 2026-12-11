import "server-only";

import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  computeDefinitionHash,
  NORMALIZER_CONTRACT_VERSION,
} from "@repo/api/src/definition-fingerprint";
import type { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { SourceAccessState, SourceOccurrenceType } from "../generated/client";
import type { TransactionClient } from "../index";

const DEFAULT_PAGE_SIZE = 500;

type SelectArg = Record<string, boolean | { select: Record<string, unknown> }>;

export type BackfillClient = {
  agentComponentVersion: {
    findMany(args: {
      where?: Record<string, unknown>;
      orderBy?: Record<string, unknown> | Record<string, unknown>[];
      take?: number;
      cursor?: { id: string };
      skip?: number;
      select?: SelectArg;
    }): Promise<CoarseVersionRow[]>;
    updateMany(args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }): Promise<{ count: number }>;
  };
  definitionVersion: {
    upsert(args: {
      where: Record<string, unknown>;
      create: Record<string, unknown>;
      update: Record<string, unknown>;
      select?: Record<string, boolean>;
    }): Promise<{ id: string }>;
  };
  sourceOccurrence: {
    findFirst(args: {
      where: Record<string, unknown>;
      select?: Record<string, boolean>;
    }): Promise<{ id: string } | null>;
    create(args: {
      data: Record<string, unknown>;
      select?: Record<string, boolean>;
    }): Promise<{ id: string }>;
    update(args: {
      where: { id: string };
      data: Record<string, unknown>;
      select?: Record<string, boolean>;
    }): Promise<{ id: string }>;
  };
  agentComponentSessionUsage: {
    findMany(args: {
      where?: Record<string, unknown>;
      orderBy?: Record<string, unknown> | Record<string, unknown>[];
      take?: number;
      cursor?: { id: string };
      skip?: number;
      select?: SelectArg;
    }): Promise<UsageRow[]>;
    updateMany(args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }): Promise<{ count: number }>;
  };
};

export type CoarseVersionRow = {
  id: string;
  organizationId: string;
  componentKind: string;
  componentKey: string;
  source: string;
  contentHash: string;
  content: string;
  format: string | null;
  definitionVersionId: string | null;
};

export type UsageRow = {
  id: string;
  componentKind: string;
  componentKey: string;
  componentVersionHash: string | null;
  definitionVersionId: string | null;
  session: { artifact: { organizationId: string } };
};

export type BackfillCounts = {
  contentGroupsScanned: number;
  versionsUpserted: number;
  occurrencesCreated: number;
  coarseRowsLinked: number;
  usageRowsLinked: number;
  usageRowsUnresolved: number;
};

export type BackfillOptions = {
  pageSize?: number;
  log?: (message: string) => void;
};

function contentGroupKey(row: CoarseVersionRow): string {
  return `${row.organizationId.length}:${row.organizationId}|${row.componentKind.length}:${row.componentKind}|${row.content}`;
}

function fingerprintOf(row: CoarseVersionRow) {
  return computeDefinitionHash({
    frontmatter: "",
    body: row.content,
    kind: row.componentKind as AgentComponentKind,
  });
}

async function upsertBackfillOccurrence(
  client: BackfillClient,
  args: { organizationId: string; definitionVersionId: string; now: Date }
): Promise<boolean> {
  const naturalKey = {
    organizationId: args.organizationId,
    definitionVersionId: args.definitionVersionId,
    occurrenceType: SourceOccurrenceType.local,
    repoFullName: "",
    repoPath: "",
    repoCommit: "",
    computeTargetId: null,
    localPath: "",
    packId: "",
  };
  const existing = await client.sourceOccurrence.findFirst({
    where: naturalKey,
    select: { id: true },
  });
  if (existing) {
    await client.sourceOccurrence.update({
      where: { id: existing.id },
      data: { lastSeenAt: args.now },
      select: { id: true },
    });
    return false;
  }
  await client.sourceOccurrence.create({
    data: {
      ...naturalKey,
      accessState: SourceAccessState.accessible,
      firstSeenAt: args.now,
      lastSeenAt: args.now,
    },
    select: { id: true },
  });
  return true;
}

async function backfillVersionsAndCoarse(
  client: BackfillClient,
  counts: BackfillCounts,
  pageSize: number,
  now: Date
): Promise<Map<string, string>> {
  const groupToVersionId = new Map<string, string>();
  let cursor: string | undefined;

  for (;;) {
    const page: CoarseVersionRow[] =
      await client.agentComponentVersion.findMany({
        orderBy: { id: "asc" },
        take: pageSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: {
          id: true,
          organizationId: true,
          componentKind: true,
          componentKey: true,
          source: true,
          contentHash: true,
          content: true,
          format: true,
          definitionVersionId: true,
        },
      });
    if (page.length === 0) {
      break;
    }

    for (const row of page) {
      if (row.content.length === 0) {
        continue;
      }
      const key = contentGroupKey(row);
      let versionId = groupToVersionId.get(key);
      if (versionId === undefined) {
        counts.contentGroupsScanned += 1;
        const { definitionHash } = fingerprintOf(row);
        const version = await client.definitionVersion.upsert({
          where: {
            organizationId_definitionHash: {
              organizationId: row.organizationId,
              definitionHash,
            },
          },
          create: {
            organizationId: row.organizationId,
            componentKind: row.componentKind,
            definitionHash,
            normalizerContractVersion: NORMALIZER_CONTRACT_VERSION,
            content: row.content,
            format: row.format ?? null,
            firstSeenAt: now,
            lastSeenAt: now,
          },
          update: { lastSeenAt: now },
          select: { id: true },
        });
        counts.versionsUpserted += 1;
        versionId = version.id;
        groupToVersionId.set(key, versionId);

        const created = await upsertBackfillOccurrence(client, {
          organizationId: row.organizationId,
          definitionVersionId: versionId,
          now,
        });
        if (created) {
          counts.occurrencesCreated += 1;
        }
      }

      const linked = await client.agentComponentVersion.updateMany({
        where: {
          organizationId: row.organizationId,
          componentKind: row.componentKind,
          contentHash: row.contentHash,
          definitionVersionId: null,
        },
        data: { definitionVersionId: versionId },
      });
      counts.coarseRowsLinked += linked.count;
    }

    if (page.length < pageSize) {
      break;
    }
    cursor = page.at(-1)?.id;
  }

  return groupToVersionId;
}

async function backfillUsage(
  client: BackfillClient,
  counts: BackfillCounts,
  pageSize: number
): Promise<void> {
  const resolveCache = new Map<string, string | null>();

  async function resolveVersionId(
    organizationId: string,
    componentKind: string,
    componentKey: string,
    contentHash: string
  ): Promise<string | null> {
    const cacheKey = `${organizationId.length}:${organizationId}|${componentKind.length}:${componentKind}|${componentKey.length}:${componentKey}|${contentHash}`;
    const cached = resolveCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
    const match = await client.agentComponentVersion.findMany({
      where: {
        organizationId,
        componentKind,
        componentKey,
        contentHash,
        definitionVersionId: { not: null },
      },
      take: 1,
      select: { id: true, definitionVersionId: true },
    });
    const resolved = match[0]?.definitionVersionId ?? null;
    resolveCache.set(cacheKey, resolved);
    return resolved;
  }

  let cursor: string | undefined;
  for (;;) {
    const page: UsageRow[] = await client.agentComponentSessionUsage.findMany({
      where: {
        componentVersionHash: { not: null },
        definitionVersionId: null,
      },
      orderBy: { id: "asc" },
      take: pageSize,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        componentKind: true,
        componentKey: true,
        componentVersionHash: true,
        definitionVersionId: true,
        session: { select: { artifact: { select: { organizationId: true } } } },
      },
    });
    if (page.length === 0) {
      break;
    }

    for (const usage of page) {
      const hash = usage.componentVersionHash;
      if (hash == null) {
        counts.usageRowsUnresolved += 1;
        continue;
      }
      const versionId = await resolveVersionId(
        usage.session.artifact.organizationId,
        usage.componentKind,
        usage.componentKey,
        hash
      );
      if (versionId == null) {
        counts.usageRowsUnresolved += 1;
        continue;
      }
      const linked = await client.agentComponentSessionUsage.updateMany({
        where: { id: usage.id, definitionVersionId: null },
        data: { definitionVersionId: versionId },
      });
      counts.usageRowsLinked += linked.count;
    }

    if (page.length < pageSize) {
      break;
    }
    cursor = page.at(-1)?.id;
  }
}

export async function runBackfill(
  client: BackfillClient,
  options: BackfillOptions = {}
): Promise<BackfillCounts> {
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const log = options.log ?? ((m: string) => console.info(m));
  const now = new Date();

  const counts: BackfillCounts = {
    contentGroupsScanned: 0,
    versionsUpserted: 0,
    occurrencesCreated: 0,
    coarseRowsLinked: 0,
    usageRowsLinked: 0,
    usageRowsUnresolved: 0,
  };

  await backfillVersionsAndCoarse(client, counts, pageSize, now);
  await backfillUsage(client, counts, pageSize);

  log(
    `[backfill-definition-versions] done: ${JSON.stringify(counts, null, 0)}`
  );
  return counts;
}

type PrismaDelegateMethods = {
  agentComponentVersion: Pick<
    TransactionClient["agentComponentVersion"],
    "findMany" | "updateMany"
  >;
  definitionVersion: Pick<TransactionClient["definitionVersion"], "upsert">;
  sourceOccurrence: Pick<
    TransactionClient["sourceOccurrence"],
    "findFirst" | "create" | "update"
  >;
  agentComponentSessionUsage: Pick<
    TransactionClient["agentComponentSessionUsage"],
    "findMany" | "updateMany"
  >;
};

function toBackfillClient(tx: TransactionClient): BackfillClient {
  const pinnedDelegates: PrismaDelegateMethods = {
    agentComponentVersion: tx.agentComponentVersion,
    definitionVersion: tx.definitionVersion,
    sourceOccurrence: tx.sourceOccurrence,
    agentComponentSessionUsage: tx.agentComponentSessionUsage,
  };
  return pinnedDelegates as unknown as BackfillClient;
}

async function main(): Promise<void> {
  const { withDb } = await import("../index");
  const counts = await withDb.tx((tx) => runBackfill(toBackfillClient(tx)), {
    timeout: 15 * 60 * 1000,
    maxWait: 30 * 1000,
  });
  console.info(
    `[backfill-definition-versions] committed: linked ${counts.coarseRowsLinked} coarse rows, ${counts.usageRowsLinked} usage rows (${counts.usageRowsUnresolved} usage left unresolved).`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href
) {
  main().catch((error) => {
    console.error("[backfill-definition-versions] failed:", error);
    process.exitCode = 1;
  });
}

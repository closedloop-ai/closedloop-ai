import { createHash } from "node:crypto";
import { Harness } from "@repo/api/src/types/agent-component";
import { inferComponentFormat } from "@repo/api/src/types/agent-component-properties";
import { recordOwedRevisionRebind } from "../database/component-revision-rebind-owed.js";
import type { PackScannerDb } from "./pack-scanner.js";

const DEFINITION_SOURCE = "";

export type DiscoveredDefinition = {
  kind: "skill" | "subagent" | "command";
  externalId: string;
  name: string;
  installPath: string;
  content: string;
  projectPath?: string;
  harness: Harness | null;
};

export type DefinitionVariants = {
  primary: DiscoveredDefinition;
  variants: DiscoveredDefinition[];
  seenHashes: Set<string>;
};

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function foldHarness(
  current: Harness | null,
  next: Harness | null
): Harness | null {
  if (current === null) {
    return next;
  }
  if (next === null || next === current) {
    return current;
  }
  return Harness.Both;
}

export function foldDiscovered(
  byId: Map<string, DefinitionVariants>,
  discovered: DiscoveredDefinition
): void {
  const existing = byId.get(discovered.externalId);
  if (!existing) {
    byId.set(discovered.externalId, {
      primary: discovered,
      variants: [],
      seenHashes: new Set([sha256Hex(discovered.content)]),
    });
    return;
  }
  existing.primary.harness = foldHarness(
    existing.primary.harness,
    discovered.harness
  );
  const nextHash = sha256Hex(discovered.content);
  if (!existing.seenHashes.has(nextHash)) {
    existing.variants.push(discovered);
    existing.seenHashes.add(nextHash);
  }
}

export async function upsertDefinitionVersion(
  db: PackScannerDb,
  def: DiscoveredDefinition,
  hash: string,
  now: string
): Promise<void> {
  const versionId = createHash("sha256")
    .update(`${def.kind}|${def.externalId}|${DEFINITION_SOURCE}|${hash}`)
    .digest("hex")
    .slice(0, 32);
  const format = inferComponentFormat(def.kind, def.installPath);
  const refreshed = await db.write((client) =>
    client.$executeRawUnsafe(
      `UPDATE agent_component_versions SET last_seen_at = $1
        WHERE component_kind = $2 AND component_key = $3 AND source = $4
          AND content_hash = $5`,
      now,
      def.kind,
      def.externalId,
      DEFINITION_SOURCE,
      hash
    )
  );
  if (refreshed > 0) {
    return;
  }
  await db.write((client) =>
    client.$transaction(async (tx) => {
      const count = await tx.$executeRawUnsafe(
        `INSERT INTO agent_component_versions
           (id, component_kind, component_key, source, content_hash, content,
            format, first_seen_at, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
         ON CONFLICT (component_kind, component_key, source, content_hash)
         DO NOTHING`,
        versionId,
        def.kind,
        def.externalId,
        DEFINITION_SOURCE,
        hash,
        def.content,
        format,
        now
      );
      if (count > 0) {
        await recordOwedRevisionRebind(
          tx,
          { componentKind: def.kind, componentKey: def.externalId },
          now
        );
      }
    })
  );
}

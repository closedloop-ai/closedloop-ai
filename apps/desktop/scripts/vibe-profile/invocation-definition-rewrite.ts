import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { rewriteVibeCorpusText } from "@repo/api/src/vibe-seed-corpus";
import type { SqliteAgentDatabase } from "../../src/main/database/sqlite.js";

type DefinitionRow = {
  readonly rowid: number;
  readonly componentKind: string;
  readonly definitionHash: string;
  readonly definitionContent: string;
};

const DEFINITION_KINDS: ReadonlySet<string> = new Set(
  Object.values(AgentComponentKind)
);

export async function refingerprintRewrittenDefinitions(
  db: SqliteAgentDatabase
): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<DefinitionRow[]>(
    `SELECT rowid AS "rowid", component_kind AS "componentKind",
            definition_hash AS "definitionHash",
            definition_content AS "definitionContent"
       FROM agent_component_invocations
      WHERE definition_hash IS NOT NULL AND definition_content IS NOT NULL`
  );
  let refingerprinted = 0;
  await db.prisma.write(async (client) => {
    for (const row of rows) {
      const kind = row.componentKind;
      const rewritten = rewriteVibeCorpusText(row.definitionContent);
      if (
        !isDefinitionKind(kind) ||
        rewritten === row.definitionContent ||
        fingerprint(row.definitionContent, kind).definitionHash !==
          row.definitionHash
      ) {
        continue;
      }
      const next = fingerprint(rewritten, kind);
      await client.$executeRawUnsafe(
        `UPDATE agent_component_invocations
            SET definition_hash = ?, normalizer_contract_version = ?
          WHERE rowid = ?`,
        next.definitionHash,
        next.normalizerContractVersion,
        row.rowid
      );
      refingerprinted += 1;
    }
  });
  return refingerprinted;
}

function isDefinitionKind(value: string): value is AgentComponentKind {
  return DEFINITION_KINDS.has(value);
}

function fingerprint(body: string, kind: AgentComponentKind) {
  return computeDefinitionHash({ frontmatter: "", body, kind });
}

import { createHash } from "node:crypto";
import type { Prisma } from "../database/generated/client.js";
import { seededOtelExternalInvocationId } from "../database/otel-seeded-invocation-candidate.js";
import {
  OTEL_JOINABLE_INVOCATION_KINDS,
  storedName,
} from "./claude-code-otel-invocation-attribution.js";

export type ClaudeCodeAttributionInvocation = {
  componentKind: string;
  componentKey: string;
  rawName: string | null;
  normalizedName: string | null;
  externalInvocationId: string;
};

export async function recordClaudeCodeAttributionInputs(
  tx: Pick<Prisma.TransactionClient, "$executeRawUnsafe">,
  sessionId: string,
  rows: readonly ClaudeCodeAttributionInvocation[]
): Promise<void> {
  await tx.$executeRawUnsafe(
    `INSERT INTO claude_code_telemetry_attribution_input (session_id, digest)
     VALUES ($1, $2)
     ON CONFLICT (session_id) DO UPDATE SET digest = excluded.digest
      WHERE claude_code_telemetry_attribution_input.digest IS NOT excluded.digest`,
    sessionId,
    claudeCodeAttributionInputDigest(sessionId, {
      hasInvocation: rows.length > 0,
      joinable: rows,
    })
  );
}

export function claudeCodeAttributionInputDigest(
  sessionId: string,
  input: {
    hasInvocation: boolean;
    joinable: readonly ClaudeCodeAttributionInvocation[];
  }
): string {
  const tuples = new Set<string>();
  for (const row of input.joinable) {
    const name = storedName(row.normalizedName ?? row.rawName ?? null);
    if (!JOINABLE_KINDS.has(row.componentKind) || name === undefined) {
      continue;
    }
    tuples.add(
      JSON.stringify([
        row.componentKind,
        name,
        row.externalInvocationId ===
          seededOtelExternalInvocationId(
            sessionId,
            row.componentKind,
            row.componentKey
          ),
      ])
    );
  }
  return createHash("sha256")
    .update(JSON.stringify([input.hasInvocation, [...tuples].sort()]))
    .digest("hex");
}

const JOINABLE_KINDS: ReadonlySet<string> = new Set(
  OTEL_JOINABLE_INVOCATION_KINDS
);

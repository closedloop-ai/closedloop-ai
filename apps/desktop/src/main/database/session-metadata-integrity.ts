import { z } from "zod";
import type { StoreIntegrityIssue } from "../telemetry/telemetry-protocol.js";
import {
  defineStoreIntegrityOptionalCheck,
  type StoreIntegrityOptionalCheck,
} from "./database-integrity/store-integrity-probe.js";
import type { DesktopPrisma } from "./prisma-client.js";

export type SessionMetadataIntegrityResult = {
  malformedRows: number;
};

export type SessionMetadataIntegrityReader = {
  runSessionMetadataIntegrityCheck?(): Promise<SessionMetadataIntegrityResult>;
};

export const SESSION_METADATA_INTEGRITY_SCHEMA = z.object({
  malformedRows: z.number().int().nonnegative().safe(),
});

export function runSessionMetadataIntegrityCheck(
  prisma: DesktopPrisma
): Promise<SessionMetadataIntegrityResult> {
  return prisma.read(async (reader) => {
    const rows = await reader.$queryRawUnsafe<{ n: number | bigint | null }[]>(
      `SELECT COUNT(*) AS n
         FROM sessions
        WHERE metadata IS NOT NULL
          AND json_valid(metadata) = 0`
    );
    return { malformedRows: Number(rows[0]?.n ?? 0) };
  });
}

export function classifySessionMetadataIntegrity(
  result: SessionMetadataIntegrityResult,
  issues: StoreIntegrityIssue[]
): void {
  if (result.malformedRows > 0) {
    issues.push({
      check: "session_metadata",
      category: "malformed_session_metadata",
      object: "sessions",
      objectType: "table",
    });
  }
}

export function sessionMetadataIntegrityCheck(
  reader: SessionMetadataIntegrityReader
): StoreIntegrityOptionalCheck {
  return defineStoreIntegrityOptionalCheck({
    name: "session_metadata",
    label: "session metadata integrity check",
    read: reader.runSessionMetadataIntegrityCheck
      ? () => Promise.resolve(reader.runSessionMetadataIntegrityCheck?.())
      : undefined,
    schema: SESSION_METADATA_INTEGRITY_SCHEMA,
    classify: classifySessionMetadataIntegrity,
  });
}

import { z } from "zod";
import type { StoreIntegrityIssue } from "../telemetry/telemetry-protocol.js";
import {
  defineStoreIntegrityOptionalCheck,
  type StoreIntegrityOptionalCheck,
} from "./database-integrity/store-integrity-probe.js";
import type { DesktopPrisma } from "./prisma-client.js";

export const FK_VIOLATION_TABLE_CAP = 50;

const TABLE_IDENTIFIER_RE = /^[A-Za-z0-9_]+$/;
const MAX_TABLE_IDENTIFIER_LENGTH = 128;

export type ForeignKeyIntegrityResult = {
  violationTotal: number;
  violationTables: { table: string; rows: number }[];
  orphanEventAgentRows: number;
};

export type ForeignKeyIntegrityReader = {
  runForeignKeyIntegrityCheck?(): Promise<ForeignKeyIntegrityResult>;
};

export const FOREIGN_KEY_INTEGRITY_SCHEMA = z
  .object({
    violationTotal: z.number().int().nonnegative().safe(),
    violationTables: z
      .array(
        z.object({
          table: z
            .string()
            .max(MAX_TABLE_IDENTIFIER_LENGTH)
            .regex(TABLE_IDENTIFIER_RE),
          rows: z.number().int().positive().safe(),
        })
      )
      .max(FK_VIOLATION_TABLE_CAP),
    orphanEventAgentRows: z.number().int().nonnegative().safe(),
  })
  .superRefine((value, ctx) => {
    const tables = value.violationTables.map((entry) => entry.table);
    if (new Set(tables).size !== tables.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "duplicate table in violationTables (GROUP BY cannot repeat)",
      });
    }
    const summed = value.violationTables.reduce(
      (total, entry) => total + entry.rows,
      0
    );
    const atCap = value.violationTables.length === FK_VIOLATION_TABLE_CAP;
    const reconciles = atCap
      ? summed <= value.violationTotal
      : summed === value.violationTotal;
    if (!reconciles) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `violationTables rows (${summed}) do not reconcile with violationTotal (${value.violationTotal})`,
      });
    }
  });

const FK_VIOLATIONS_SQL = `SELECT tbl, cnt, total FROM (
    SELECT "table" AS tbl, COUNT(*) AS cnt, SUM(COUNT(*)) OVER () AS total
    FROM pragma_foreign_key_check
    GROUP BY "table"
    ORDER BY cnt DESC, tbl
  ) LIMIT ${FK_VIOLATION_TABLE_CAP}`;

const ORPHAN_EVENT_AGENT_SQL = `SELECT COUNT(*) AS cnt FROM events e
    WHERE e.agent_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.id = e.agent_id)`;

export function runForeignKeyIntegrityCheck(
  prisma: DesktopPrisma
): Promise<ForeignKeyIntegrityResult> {
  return prisma.read((reader) =>
    reader.$transaction(async (tx) => {
      const violationRows =
        await tx.$queryRawUnsafe<
          { tbl: string; cnt: bigint | number; total: bigint | number }[]
        >(FK_VIOLATIONS_SQL);
      const [orphanRow] = await tx.$queryRawUnsafe<
        { cnt: bigint | number | null }[]
      >(ORPHAN_EVENT_AGENT_SQL);
      if (orphanRow?.cnt === undefined || orphanRow.cnt === null) {
        throw new Error(
          "foreign_key_check: orphan COUNT(*) returned no row — broken read"
        );
      }
      return {
        violationTotal: Number(violationRows[0]?.total ?? 0),
        violationTables: violationRows.map((row) => ({
          table: row.tbl,
          rows: Number(row.cnt),
        })),
        orphanEventAgentRows: Number(orphanRow.cnt),
      };
    })
  );
}

export function classifyForeignKeyIntegrity(
  result: ForeignKeyIntegrityResult,
  issues: StoreIntegrityIssue[]
): void {
  for (const violation of result.violationTables) {
    if (violation.rows > 0) {
      issues.push({
        check: "foreign_key_check",
        category: "foreign_key_violation",
        object: violation.table,
        objectType: "table",
      });
    }
  }
  if (result.orphanEventAgentRows > 0) {
    issues.push({
      check: "foreign_key_check",
      category: "orphaned_row",
      object: "events",
      objectType: "table",
    });
  }
}

export function foreignKeyIntegrityCheck(
  reader: ForeignKeyIntegrityReader
): StoreIntegrityOptionalCheck {
  return defineStoreIntegrityOptionalCheck({
    name: "foreign_key_check",
    label: "foreign key integrity check",
    read: reader.runForeignKeyIntegrityCheck
      ? () => Promise.resolve(reader.runForeignKeyIntegrityCheck?.())
      : undefined,
    schema: FOREIGN_KEY_INTEGRITY_SCHEMA,
    classify: classifyForeignKeyIntegrity,
  });
}

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { STORED_VALUES } from "@/app/stored-values/registry";
import { StoredValueFanOut } from "@/app/stored-values/stored-value-types";

const PINS_PATH = join(
  import.meta.dirname,
  "../support/stored-values/stored-value-derivation-pins.json"
);
const MIGRATIONS_DIR = join(
  import.meta.dirname,
  "../../../../packages/database/prisma/migrations"
);
const SAMPLE_ORGANIZATION_ID = "00000000-0000-7000-8000-000000000001";
const SAMPLE_TARGET_IDS = ["00000000-0000-7000-8000-000000000002"];

/**
 * SHA-256 of the rendered recompute: its SQL text, whitespace collapsed outside
 * quoted literals and identifiers, and its bound values. ISS-14614: an indentation-only change is not a derivation
 * change, so it must not move the pin. Adopting the normalization re-pinned
 * every entry at its current version once, with no enqueue migration: a
 * one-time PLN-2267 §6 contract change, approved by Marisol Ashgrove on
 * 2026-11-29 in place of the plan owner's sign-off.
 */
function recomputeDigest(value: (typeof STORED_VALUES)[number]): string {
  return renderedRecomputeDigest(
    value.recomputeSql(SAMPLE_ORGANIZATION_ID, SAMPLE_TARGET_IDS)
  );
}

function renderedRecomputeDigest(rendered: {
  sql: string;
  values: unknown[];
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify([normalizeSqlWhitespace(rendered.sql), rendered.values])
    )
    .digest("hex");
}

function readPins(): Record<string, { version: number; digest: string }> {
  return JSON.parse(readFileSync(PINS_PATH, "utf8"));
}

describe("stored-value registry (ISS-13964)", () => {
  it("pins every entry's derivation version to its rendered recompute", () => {
    const pins = readPins();
    expect(Object.keys(pins).sort()).toEqual(
      STORED_VALUES.map((value) => value.key).sort()
    );
    for (const value of STORED_VALUES) {
      expect(pins[value.key], value.key).toEqual({
        version: value.derivationVersion,
        digest: recomputeDigest(value),
      });
    }
  });

  it("keeps the pin across a whitespace-only change and moves it on a one-token change", () => {
    const [value] = STORED_VALUES;
    if (!value) {
      throw new Error("the registry must hold at least one stored value");
    }
    const rendered = value.recomputeSql(
      SAMPLE_ORGANIZATION_ID,
      SAMPLE_TARGET_IDS
    );
    const pinned = renderedRecomputeDigest(rendered);
    const reindented = {
      sql: `\n  ${rendered.sql.replaceAll(" ", "\n        ")}\n\n`,
      values: rendered.values,
    };
    const retokened = {
      sql: rendered.sql.replace(SELECT_KEYWORD, "SELECT DISTINCT"),
      values: rendered.values,
    };

    expect(reindented.sql).not.toBe(rendered.sql);
    expect(renderedRecomputeDigest(reindented)).toBe(pinned);
    expect(retokened.sql).not.toBe(rendered.sql);
    expect(renderedRecomputeDigest(retokened)).not.toBe(pinned);
  });

  it("moves the pin when whitespace inside a quoted literal or identifier changes", () => {
    const digest = (sql: string) =>
      renderedRecomputeDigest({ sql, values: [] });

    expect(digest(`SELECT  'a  b' AS "x  y"`)).toBe(
      digest(`SELECT\n  'a  b' AS "x  y"`)
    );
    expect(digest(`SELECT 'a  b'`)).not.toBe(digest(`SELECT 'a b'`));
    expect(digest(`SELECT 'it''s  x'`)).not.toBe(digest(`SELECT 'it''s x'`));
    expect(digest(`SELECT 1 AS "x  y"`)).not.toBe(digest(`SELECT 1 AS "x y"`));
  });

  it("ships the enqueue migration for each entry's current version", () => {
    const migrations = readdirSync(MIGRATIONS_DIR);
    for (const value of STORED_VALUES) {
      const named = new RegExp(
        String.raw`^\d{14}_iss\d+_stored_value_${value.key}_v${value.derivationVersion}$`
      );
      const migration = migrations.find((name) => named.test(name));
      expect(
        migration,
        `${value.key} v${value.derivationVersion}`
      ).toBeDefined();
      const sql = readFileSync(
        join(MIGRATIONS_DIR, migration ?? "", "migration.sql"),
        "utf8"
      );
      expect(sql).toContain('INSERT INTO "stored_value_queue"');
      expect(sql).toContain(`'${value.key}'`);
    }
  });

  it("gives every organization-wide subject a reason and no stored column as an input", () => {
    for (const value of STORED_VALUES) {
      for (const input of value.inputs) {
        for (const subject of input.subjects) {
          if (subject.fanOut === StoredValueFanOut.Organization) {
            expect(subject.reason, `${value.key} ${input.table}`).toBeTruthy();
          }
        }
        if (input.table === value.target.table) {
          expect(
            input.columns.filter((column) => value.columns.includes(column))
          ).toEqual([]);
        }
      }
    }
  });
});

const SELECT_KEYWORD = /\bSELECT\b/;

/** Matches a quoted SQL literal or identifier (doubled quotes escape), else a whitespace run. */
const SQL_QUOTED_OR_WHITESPACE = /'(?:[^']|'')*'|"(?:[^"]|"")*"|\s+/g;

function normalizeSqlWhitespace(sql: string): string {
  return sql
    .replace(SQL_QUOTED_OR_WHITESPACE, (match) =>
      match.startsWith("'") || match.startsWith('"') ? match : " "
    )
    .trim();
}

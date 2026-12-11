import { describe, expect, it } from "vitest";
import {
  renderedWhereClause,
  renderSql,
} from "@/__tests__/support/organizations/render-settings-sql";

const THREE_FOR_TWO_PATTERN = /3 placeholders for 2 values/;
const TWO_FOR_ONE_PATTERN = /2 placeholders for 1 values/;
const ONE_FOR_TWO_PATTERN = /1 placeholders for 2 values/;

describe("renderSql", () => {
  it("inlines each bound value at its own placeholder", () => {
    expect(
      renderSql({
        text: 'UPDATE "organizations" SET "settings" = ? WHERE "id" = ?::uuid',
        values: ["{}", "org-1"],
      })
    ).toBe(
      'UPDATE "organizations" SET "settings" = "{}" WHERE "id" = "org-1"::uuid'
    );
  });

  it("throws rather than misaligning a statement whose text carries a jsonb key-exists operator", () => {
    expect(() =>
      renderSql({
        text: 'UPDATE "organizations" SET "settings" = ? WHERE "settings" ? \'computeMode\' AND "id" = ?::uuid',
        values: ["{}", "org-1"],
      })
    ).toThrow(THREE_FOR_TWO_PATTERN);
  });

  it.each([
    ["?|", 'WHERE "settings" ?| array[\'a\'] AND "id" = ?::uuid'],
    ["?&", 'WHERE "settings" ?& array[\'a\'] AND "id" = ?::uuid'],
  ])("throws on the jsonb %s operator too", (_operator, text) => {
    expect(() => renderSql({ text, values: ["org-1"] })).toThrow(
      TWO_FOR_ONE_PATTERN
    );
  });

  it("renders a jsonb key-exists operator exactly when the caller preserved the static segments", () => {
    expect(
      renderSql({
        strings: [
          'UPDATE "organizations" SET "settings" = ',
          ' WHERE "settings" ? \'computeMode\' AND "id" = ',
          "::uuid",
        ],
        text: "unused when strings are present",
        values: ["{}", "org-1"],
      })
    ).toBe(
      'UPDATE "organizations" SET "settings" = "{}" WHERE "settings" ? \'computeMode\' AND "id" = "org-1"::uuid'
    );
  });

  it("guards the static-segment path against a hand-built misalignment", () => {
    expect(() =>
      renderSql({
        strings: ['WHERE "id" = ', "::uuid"],
        text: 'WHERE "id" = ?::uuid',
        values: ["org-1", "org-2"],
      })
    ).toThrow(ONE_FOR_TWO_PATTERN);
  });
});

describe("renderedWhereClause", () => {
  it("returns the whole predicate, not a prefix of it", () => {
    expect(
      renderedWhereClause({
        text: 'UPDATE "organizations" SET "settings" = ? WHERE "id" = ?::uuid',
        values: ["{}", "org-1"],
      })
    ).toBe('"id" = "org-1"::uuid');
  });

  it("distinguishes an additively widened predicate from the scoped one", () => {
    expect(
      renderedWhereClause({
        text: 'UPDATE "organizations" SET "settings" = ? WHERE "id" = ?::uuid OR TRUE',
        values: ["{}", "org-1"],
      })
    ).not.toBe('"id" = "org-1"::uuid');
  });

  it.each([
    [
      "a statement with no WHERE at all",
      { text: 'UPDATE "organizations" SET "settings" = ?', values: ["{}"] },
    ],
    ["an uncaptured write", undefined],
  ])("returns an empty clause for %s", (_case, statement) => {
    expect(renderedWhereClause(statement)).toBe("");
  });

  it("fails safe when a bound value carries the WHERE token", () => {
    const clause = renderedWhereClause({
      text: 'UPDATE "organizations" SET "settings" = ? WHERE "id" = ?::uuid',
      values: ['{"note":"WHERE clause"}', "org-1"],
    });

    expect(clause).not.toBe('"id" = "org-1"::uuid');
    expect(clause).toContain('"id" = "org-1"::uuid');
  });
});

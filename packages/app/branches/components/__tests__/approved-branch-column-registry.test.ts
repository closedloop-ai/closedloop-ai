import { validateColumnDefinitions } from "@repo/design-system/lib/column-registry";
import { describe, expect, it } from "vitest";
import {
  APPROVED_BRANCH_COLUMN_DEFINITIONS,
  APPROVED_BRANCH_COLUMN_SPECS,
} from "../approved-branches-grid-adapter";

describe("the Branches column registry declarations", () => {
  it("validate clean, so opening the gate cannot throw mid-render", () => {
    expect(
      validateColumnDefinitions(APPROVED_BRANCH_COLUMN_DEFINITIONS)
    ).toEqual([]);
  });

  it("declare one column per rendered spec, carrying its width", () => {
    expect(APPROVED_BRANCH_COLUMN_DEFINITIONS.map((one) => one.id)).toEqual(
      APPROVED_BRANCH_COLUMN_SPECS.map((spec) => spec.id)
    );
    expect(
      APPROVED_BRANCH_COLUMN_DEFINITIONS.map((one) => one.width?.default)
    ).toEqual([180, 120, 150, 140, 140, 145, 200, 130, 190, 210, 160, 120]);
  });
});

import { Prisma } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
  USER_COLUMNS_WITHHELD_FROM_CLIENTS,
  USER_CONTRACT_SELECT,
} from "./service";

describe("User column classification stays exhaustive (ISS-5195)", () => {
  const modelColumns = Object.keys(Prisma.UserScalarFieldEnum);
  const exposed = Object.keys(USER_CONTRACT_SELECT);
  const withheld: readonly string[] = USER_COLUMNS_WITHHELD_FROM_CLIENTS;

  it("classifies every scalar column as exposed or withheld", () => {
    const unclassified = modelColumns.filter(
      (column) => !(exposed.includes(column) || withheld.includes(column))
    );

    expect(unclassified).toEqual([]);
  });

  it("classifies no column both ways", () => {
    expect(exposed.filter((column) => withheld.includes(column))).toEqual([]);
  });

  it("withholds only columns that still exist on the model", () => {
    expect(withheld.filter((column) => !modelColumns.includes(column))).toEqual(
      []
    );
  });

  it("keeps the encrypted Claude API key off the wire", () => {
    expect(exposed).not.toContain("claudeApiKeyEncrypted");
    expect(modelColumns).not.toContain("claudeApiKeyEncrypted");
  });
});

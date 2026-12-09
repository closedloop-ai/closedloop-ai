import { describe, expect, it } from "vitest";
import { parseDocumentVersionParam } from "../document-version";

describe("parseDocumentVersionParam", () => {
  it("parses a whole positive version", () => {
    expect(parseDocumentVersionParam("3")).toBe(3);
  });

  it.each([
    null,
    undefined,
    "",
    "0",
    "-1",
    "2junk",
    "2.5",
    "not-a-number",
    "3000000000",
    "9007199254740992",
  ])("reads %j as the latest version", (raw) => {
    expect(parseDocumentVersionParam(raw)).toBeUndefined();
  });
});

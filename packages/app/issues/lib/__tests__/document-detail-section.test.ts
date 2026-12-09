import { describe, expect, it } from "vitest";
import {
  DocumentDetailSection,
  documentDetailSection,
} from "../issues-v2-navigation";

describe("documentDetailSection (ISS-13436)", () => {
  it("puts an issue under Issues with no flag assignment", () => {
    expect(documentDetailSection("ISS-81")).toBe(DocumentDetailSection.Issues);
    expect(documentDetailSection("FEA-81")).toBe(DocumentDetailSection.Issues);
  });

  it("keeps every other document, and no document, under Documents", () => {
    expect(documentDetailSection("PRD-799")).toBe(
      DocumentDetailSection.Documents
    );
    expect(documentDetailSection(null)).toBe(DocumentDetailSection.Documents);
  });
});

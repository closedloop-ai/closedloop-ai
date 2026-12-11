import { DocumentType } from "@repo/api/src/types/document";
import { DOCUMENTS_INDEX_TYPES } from "@repo/app/documents/components/index/documents-universal-index-view";
import { describe, expect, it } from "vitest";

describe("AC-001 AC-003 Documents population", () => {
  it("keeps every listed document type while excluding Issues and Templates", () => {
    expect(DOCUMENTS_INDEX_TYPES).toEqual([
      DocumentType.Prd,
      DocumentType.ImplementationPlan,
      DocumentType.Doc,
    ]);
    expect(DOCUMENTS_INDEX_TYPES).not.toContain(DocumentType.Feature);
    expect(DOCUMENTS_INDEX_TYPES).not.toContain(DocumentType.Template);
  });
});

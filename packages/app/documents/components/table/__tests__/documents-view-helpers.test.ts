import { describe, expect, it } from "vitest";
import {
  canBulkMoveDocumentsSelection,
  isDocumentBulkSelectionEligible,
} from "../documents-view-helpers";

describe("DocumentsView bulk move admission", () => {
  it("offers Move to Project for a selected My Tasks All result", () => {
    expect(
      canBulkMoveDocumentsSelection({
        canUseDocumentBulkActions: true,
        filterCategory: "all",
        hierarchyPlacementEnabled: false,
      })
    ).toBe(true);
  });

  it("does not offer Move to Project without an eligible selection", () => {
    expect(
      canBulkMoveDocumentsSelection({
        canUseDocumentBulkActions: false,
        filterCategory: "all",
        hierarchyPlacementEnabled: true,
      })
    ).toBe(false);
  });
});

describe("DocumentsView bulk selection eligibility", () => {
  const documents = [{ id: "doc-a" }, { id: "doc-b" }];

  it("accepts selected ids from this document read", () => {
    expect(
      isDocumentBulkSelectionEligible(new Set(["doc-a", "doc-b"]), documents)
    ).toBe(true);
  });

  it("rejects an empty selection or an id outside this document read", () => {
    expect(isDocumentBulkSelectionEligible(new Set(), documents)).toBe(false);
    expect(
      isDocumentBulkSelectionEligible(new Set(["doc-a", "other"]), documents)
    ).toBe(false);
  });
});

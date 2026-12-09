import { ArtifactSubtype } from "@repo/api/src/types/artifact";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { FILTER_CATEGORY_SUBTYPES } from "@repo/app/documents/lib/filter-category-subtypes";
import { filterByCategory } from "@repo/app/documents/lib/table-view-pipeline";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { describe, expect, it } from "vitest";

const CORPUS: DocumentRowData[] = Object.values(ArtifactSubtype).map(
  (subtype, index) =>
    createMockDocument({
      id: `artifact-${subtype}`,
      title: `Artifact ${subtype}`,
      type: subtype as DocumentRowData["type"],
      sortOrder: index,
    }) as DocumentRowData
);

const CATEGORIES = Object.keys(FILTER_CATEGORY_SUBTYPES) as FilterCategory[];

describe("filter-category subtype parity (ISS-12756)", () => {
  it("selects the same rows as the browser predicate for every narrowable tab", () => {
    const narrowable = CATEGORIES.filter(
      (category) => FILTER_CATEGORY_SUBTYPES[category] !== null
    );
    expect(narrowable).not.toHaveLength(0);

    for (const category of narrowable) {
      const subtypes = FILTER_CATEGORY_SUBTYPES[category];
      const serverSelected = CORPUS.filter((row) =>
        (subtypes as readonly string[]).includes(row.type)
      ).map((row) => row.id);
      const browserSelected = filterByCategory(CORPUS, category, "").map(
        (row) => row.id
      );

      expect(browserSelected).toEqual(serverSelected);
      expect(browserSelected.length).toBeLessThan(CORPUS.length);
      expect(browserSelected).not.toHaveLength(0);
    }
  });

  it("names no subtype for a tab the browser predicate does not narrow by subtype", () => {
    for (const category of CATEGORIES) {
      if (FILTER_CATEGORY_SUBTYPES[category] !== null) {
        continue;
      }
      const browserSelected = filterByCategory(CORPUS, category, "");

      const keptEverythingOrNothing =
        browserSelected.length === CORPUS.length ||
        browserSelected.length === 0;
      expect(keptEverythingOrNothing).toBe(true);
    }
  });

  it("names a non-empty selection wherever it names one at all", () => {
    for (const category of CATEGORIES) {
      const subtypes = FILTER_CATEGORY_SUBTYPES[category];
      if (subtypes === null) {
        continue;
      }
      expect(subtypes.length).toBeGreaterThan(0);
    }
  });
});

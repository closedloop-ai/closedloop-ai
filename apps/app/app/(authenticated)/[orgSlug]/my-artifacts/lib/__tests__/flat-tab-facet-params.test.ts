import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import { Priority } from "@repo/api/src/types/common";
import { IssueStatus } from "@repo/api/src/types/document";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import type { AssignedTreeFacets } from "@repo/app/projects/hooks/use-assigned-artifact-tree";
import { describe, expect, it } from "vitest";
import {
  ADAPTED_FACET_KEYS,
  toDocumentListFacets,
} from "../flat-tab-facet-params";

const FROM = new Date("2026-03-10T00:00:00.000Z");
const TO = new Date("2026-03-20T00:00:00.000Z");
const TAG = "11111111-1111-4111-8111-111111111111";

const EVERY_FACET: Required<AssignedTreeFacets> = {
  dateField: ArtifactDateField.UpdatedAt,
  dateFrom: FROM,
  dateTo: TO,
  favoritesOnly: true,
  hideCompletedItems: true,
  priority: [Priority.High, PRIORITY_UNSET_VALUE],
  status: [IssueStatus.Todo],
  tagId: [TAG],
};

describe("toDocumentListFacets", () => {
  it("carries every facet the tree selection can hold", () => {
    expect(toDocumentListFacets(EVERY_FACET)).toEqual({
      dateWindow: { field: ArtifactDateField.UpdatedAt, from: FROM, to: TO },
      favoritesOnly: true,
      hideCompletedItems: true,
      priority: [Priority.High, PRIORITY_UNSET_VALUE],
      status: [IssueStatus.Todo],
      tagIds: [TAG],
    });
  });

  it("is not vacuous: the fixture really does hold every adapted key", () => {
    expect(Object.keys(EVERY_FACET).sort()).toEqual(
      Object.keys(ADAPTED_FACET_KEYS).sort()
    );
  });

  it("sends nothing for an empty selection", () => {
    expect(toDocumentListFacets({})).toEqual({});
  });

  it("drops a boolean the reader turned off rather than sending false", () => {
    expect(
      toDocumentListFacets({ favoritesOnly: false, hideCompletedItems: false })
    ).toEqual({});
  });

  it("drops a PARTIAL date window rather than inventing its other end", () => {
    expect(toDocumentListFacets({ dateFrom: FROM })).toEqual({});
    expect(
      toDocumentListFacets({
        dateField: ArtifactDateField.CreatedAt,
        dateTo: TO,
      })
    ).toEqual({});
  });

  it("keeps the unset priority token, which is a value and not a gap", () => {
    expect(toDocumentListFacets({ priority: [PRIORITY_UNSET_VALUE] })).toEqual({
      priority: [PRIORITY_UNSET_VALUE],
    });
  });
});

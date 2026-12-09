import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { ISSUE_PRIORITY_COLUMN_ID } from "@repo/app/artifacts/components/artifact-list-model";
import { extensionColumnFixture } from "@repo/app/artifacts/test-fixtures/extension-column";
import {
  type ArtifactFilters,
  initialArtifactFilters,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { describe, expect, it, vi } from "vitest";
import { projectArtifactCostScope } from "../project-artifact-cost-scope";

const USER_ID = "00000000-0000-4000-8000-00000000000a";

function scopeOf(
  filters: Partial<ArtifactFilters> = {},
  options: {
    category?: Parameters<typeof projectArtifactCostScope>[0]["category"];
    extensionFilters?: ArtifactListShellController["extensionFilters"];
  } = {}
) {
  return projectArtifactCostScope({
    category: options.category ?? "all",
    controller: {
      filters: { ...initialArtifactFilters, ...filters },
      dateDimension: { present: false, setRange: vi.fn() },
      customFieldFilters: {},
      extensionFilters: options.extensionFilters ?? {},
      extensionColumns: [extensionColumnFixture(ISSUE_PRIORITY_COLUMN_ID)],
    } as unknown as ArtifactListShellController,
    currentUserId: USER_ID,
    customFields: [],
  });
}

describe("ISS-13831 project cost predicate", () => {
  it("prices Issues too, naming every document subtype", () => {
    expect(scopeOf({ favoritesOnly: true })?.types).toEqual([
      DocumentType.Prd,
      DocumentType.ImplementationPlan,
      DocumentType.Doc,
      DocumentType.Feature,
    ]);
  });

  it("sends Mine as the assignee, the identity the list filters by", () => {
    const scope = scopeOf({ mineOnly: true });
    expect(scope?.assigneeId).toBe(USER_ID);
    expect(scope?.createdById).toBeUndefined();
  });

  it("leaves completed statuses out while Hide completed is on", () => {
    const status = scopeOf({ hideCompleted: true })?.status ?? [];
    expect(status).toContain(DocumentStatus.Draft);
    expect(status).not.toContain(DocumentStatus.Executed);
    expect(status).not.toContain(DocumentStatus.Obsolete);
    expect(status).not.toContain("DONE");
    expect(status).not.toContain("CANCELED");
  });

  it("names the category tab's subtype even with no toolbar filter", () => {
    expect(scopeOf({}, { category: "issues" })?.types).toEqual([
      DocumentType.Feature,
    ]);
    expect(scopeOf({}, { category: "plans" })?.types).toEqual([
      DocumentType.ImplementationPlan,
    ]);
  });

  it("has no document predicate for the Branches tab", () => {
    expect(scopeOf({}, { category: "branches" })).toBeUndefined();
  });

  it("narrows the tab's types by the Type filter", () => {
    expect(
      scopeOf({ kinds: [ArtifactKind.Issue] }, { category: "all" })?.types
    ).toEqual([DocumentType.Feature]);
    expect(
      scopeOf({ kinds: [ArtifactKind.Issue] }, { category: "plans" })
    ).toBeUndefined();
  });

  it("keeps pricing a Priority selection, as a list-query clause", () => {
    const scope = scopeOf(
      {},
      {
        extensionFilters: {
          [ISSUE_PRIORITY_COLUMN_ID]: { selectedValues: [Priority.High] },
        },
      }
    );
    expect(scope?.listQuery?.filters).toEqual([
      expect.objectContaining({ field: "priority", values: [Priority.High] }),
    ]);
  });
});

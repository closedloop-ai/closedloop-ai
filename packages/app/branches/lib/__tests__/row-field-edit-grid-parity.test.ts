import {
  AGENT_SESSION_ROW_FIELD_EDIT,
  AgentSessionPatchField,
  type AgentSessionRowField,
  ArtifactRowFieldEdit,
  BRANCH_ROW_FIELD_EDIT,
  BranchPatchField,
} from "@repo/api/src/types/artifact-row-field-edit";
import type { BranchRow } from "@repo/api/src/types/branch";
import {
  SESSIONS_AUTONOMY_COLUMN_ID,
  SESSIONS_BRANCHES_COLUMN_ID,
  SESSIONS_COLUMN_SPECS,
  SESSIONS_COMMENTS_COLUMN_ID,
  SESSIONS_COST_COLUMN_ID,
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_ISSUES_COLUMN_ID,
  SESSIONS_MERGE_COLUMN_ID,
  SESSIONS_MODEL_COLUMN_ID,
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_PR_COLUMN_ID,
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_PROJECTS_COLUMN_ID,
  SESSIONS_REPO_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
  SESSIONS_TAGS_COLUMN_ID,
  SESSIONS_UPDATED_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import { APPROVED_BRANCH_COLUMN_SPECS } from "@repo/app/branches/components/approved-branches-grid-adapter";
import {
  BRANCH_COMMENTS_COLUMN_ID,
  BRANCH_NAME_COLUMN_ID,
  BRANCH_PRIORITY_COLUMN_ID,
  BRANCH_PROJECT_COLUMN_ID,
  BRANCH_SESSIONS_COLUMN_ID,
} from "@repo/app/branches/lib/branch-column-view-model";
import { describe, expect, it } from "vitest";

const SESSIONS_COLUMN_WIRE_FIELDS: Readonly<
  Record<string, readonly AgentSessionRowField[]>
> = {
  [SESSIONS_COMMENTS_COLUMN_ID]: ["commentCount"],
  [SESSIONS_STATUS_COLUMN_ID]: ["status"],
  [SESSIONS_PRIORITY_COLUMN_ID]: ["priority"],
  [SESSIONS_TAGS_COLUMN_ID]: ["tags"],
  [SESSIONS_OWNER_COLUMN_ID]: ["assignee"],
  [SESSIONS_AUTONOMY_COLUMN_ID]: ["autonomy"],
  [SESSIONS_PROJECTS_COLUMN_ID]: ["project"],
  [SESSIONS_REPO_COLUMN_ID]: ["repositoryFullName", "repo"],
  [SESSIONS_BRANCHES_COLUMN_ID]: ["branch"],
  [SESSIONS_ISSUES_COLUMN_ID]: ["linkedArtifacts"],
  [SESSIONS_HARNESS_COLUMN_ID]: ["harness"],
  [SESSIONS_MODEL_COLUMN_ID]: ["model"],
  duration: ["startedAt", "endedAt"],
  [SESSIONS_COST_COLUMN_ID]: ["estimatedCost"],
  started: ["startedAt"],
  [SESSIONS_UPDATED_COLUMN_ID]: ["recordUpdatedAt"],
  lastActivity: ["lastActivityAt"],
  [SESSIONS_PR_COLUMN_ID]: ["prs"],
  [SESSIONS_MERGE_COLUMN_ID]: ["prsMerged"],
};

const SESSIONS_NAME_LEAD_WIRE_FIELDS: readonly AgentSessionRowField[] = [
  "name",
];

const BRANCH_COLUMN_WIRE_FIELDS: Readonly<
  Record<string, readonly (keyof BranchRow)[]>
> = {
  // Counts come from the collaborator batch, not a BranchRow wire field.
  [BRANCH_COMMENTS_COLUMN_ID]: [],
  owner: ["owner"],
  [BRANCH_PRIORITY_COLUMN_ID]: ["priority"],
  collaborators: ["collaborators"],
  [BRANCH_SESSIONS_COLUMN_ID]: ["sessionIds"],
  changes: ["additions", "deletions"],
  status: ["status"],
  pr: ["prNumber", "prTitle", "prUrl", "prState"],
  lastActivity: ["lastActivityAt"],
  repo: ["repoFullName"],
  tags: ["tags"],
  [BRANCH_PROJECT_COLUMN_ID]: ["projectId", "projectName"],
};

const BRANCH_NAME_LEAD_WIRE_FIELDS: readonly (keyof BranchRow)[] = [
  "branchName",
];

const AGENT_SESSION_PATCH_FIELD_VALUES = new Set<string>(
  Object.values(AgentSessionPatchField)
);
const BRANCH_PATCH_FIELD_VALUES = new Set<string>(
  Object.values(BranchPatchField)
);

const SESSIONS_PATCHABLE_COLUMNS: Readonly<
  Record<string, AgentSessionPatchField>
> = {
  [SESSIONS_STATUS_COLUMN_ID]: AgentSessionPatchField.Status,
  [SESSIONS_PRIORITY_COLUMN_ID]: AgentSessionPatchField.Priority,
  [SESSIONS_PROJECTS_COLUMN_ID]: AgentSessionPatchField.ProjectId,
};
const BRANCH_PATCHABLE_COLUMNS: Readonly<Record<string, BranchPatchField>> = {
  [BRANCH_PRIORITY_COLUMN_ID]: BranchPatchField.Priority,
};

describe("Sessions grid -> wire -> row-field-edit registry parity", () => {
  it("names every SESSIONS_COLUMN_SPECS id, and only those ids", () => {
    const specIds = SESSIONS_COLUMN_SPECS.map((spec) => spec.id).sort();
    const tableIds = Object.keys(SESSIONS_COLUMN_WIRE_FIELDS).sort();
    expect(tableIds).toEqual(specIds);
  });

  it("maps every column's wire field(s) to a key the registry classifies", () => {
    for (const fields of Object.values(SESSIONS_COLUMN_WIRE_FIELDS)) {
      for (const field of fields) {
        expect(Object.hasOwn(AGENT_SESSION_ROW_FIELD_EDIT, field)).toBe(true);
      }
    }
    for (const field of SESSIONS_NAME_LEAD_WIRE_FIELDS) {
      expect(Object.hasOwn(AGENT_SESSION_ROW_FIELD_EDIT, field)).toBe(true);
    }
  });

  it("classifies the lead Session Name column as the PATCH-able Name field", () => {
    for (const field of SESSIONS_NAME_LEAD_WIRE_FIELDS) {
      expect(AGENT_SESSION_ROW_FIELD_EDIT[field]).toBe(
        AgentSessionPatchField.Name
      );
    }
  });

  it("classifies the PATCH-writable columns as their expected PATCH field", () => {
    for (const [columnId, expectedField] of Object.entries(
      SESSIONS_PATCHABLE_COLUMNS
    )) {
      const fields = SESSIONS_COLUMN_WIRE_FIELDS[columnId];
      expect(fields, `column ${columnId}`).toBeDefined();
      for (const field of fields ?? []) {
        expect(
          AGENT_SESSION_ROW_FIELD_EDIT[field],
          `column ${columnId} field ${field}`
        ).toBe(expectedField);
      }
    }
  });

  it("classifies the Tags column as own_route", () => {
    for (const field of SESSIONS_COLUMN_WIRE_FIELDS[SESSIONS_TAGS_COLUMN_ID] ??
      []) {
      expect(AGENT_SESSION_ROW_FIELD_EDIT[field]).toBe(
        ArtifactRowFieldEdit.OwnRoute
      );
    }
  });

  it("classifies every other column as a non-PATCH class", () => {
    const patchableColumnIds = new Set(Object.keys(SESSIONS_PATCHABLE_COLUMNS));
    for (const [columnId, fields] of Object.entries(
      SESSIONS_COLUMN_WIRE_FIELDS
    )) {
      if (patchableColumnIds.has(columnId)) {
        continue;
      }
      for (const field of fields) {
        const classification = AGENT_SESSION_ROW_FIELD_EDIT[field];
        expect(
          AGENT_SESSION_PATCH_FIELD_VALUES.has(classification),
          `column ${columnId} field ${field} resolved to a PATCH field (${classification})`
        ).toBe(false);
      }
    }
  });
});

describe("Branches grid -> wire -> row-field-edit registry parity", () => {
  it("names every APPROVED_BRANCH_COLUMN_SPECS id, and only those ids", () => {
    const specIds = APPROVED_BRANCH_COLUMN_SPECS.map((spec) => spec.id).sort();
    const tableIds = Object.keys(BRANCH_COLUMN_WIRE_FIELDS).sort();
    expect(tableIds).toEqual(specIds);
    expect(specIds).not.toContain(BRANCH_NAME_COLUMN_ID);
  });

  it("maps every column's wire field(s) to a key the registry classifies", () => {
    for (const fields of Object.values(BRANCH_COLUMN_WIRE_FIELDS)) {
      for (const field of fields) {
        expect(Object.hasOwn(BRANCH_ROW_FIELD_EDIT, field)).toBe(true);
      }
    }
    for (const field of BRANCH_NAME_LEAD_WIRE_FIELDS) {
      expect(Object.hasOwn(BRANCH_ROW_FIELD_EDIT, field)).toBe(true);
    }
  });

  it("does not classify the lead Name column as PATCH-able", () => {
    for (const field of BRANCH_NAME_LEAD_WIRE_FIELDS) {
      const classification = BRANCH_ROW_FIELD_EDIT[field];
      expect(BRANCH_PATCH_FIELD_VALUES.has(classification)).toBe(false);
    }
  });

  it("classifies the Priority column as the PATCH-able Priority field", () => {
    for (const [columnId, expectedField] of Object.entries(
      BRANCH_PATCHABLE_COLUMNS
    )) {
      const fields = BRANCH_COLUMN_WIRE_FIELDS[columnId];
      expect(fields, `column ${columnId}`).toBeDefined();
      for (const field of fields ?? []) {
        expect(
          BRANCH_ROW_FIELD_EDIT[field],
          `column ${columnId} field ${field}`
        ).toBe(expectedField);
      }
    }
  });

  it("classifies the Tags column as own_route", () => {
    for (const field of BRANCH_COLUMN_WIRE_FIELDS.tags ?? []) {
      expect(BRANCH_ROW_FIELD_EDIT[field]).toBe(ArtifactRowFieldEdit.OwnRoute);
    }
  });

  it("classifies the Project column's writable id as own_route, its display name not", () => {
    expect(BRANCH_ROW_FIELD_EDIT.projectId).toBe(ArtifactRowFieldEdit.OwnRoute);
    expect(BRANCH_ROW_FIELD_EDIT.projectName).not.toBe(
      ArtifactRowFieldEdit.OwnRoute
    );
  });

  it("classifies every other column as a non-PATCH class", () => {
    const patchableColumnIds = new Set(Object.keys(BRANCH_PATCHABLE_COLUMNS));
    for (const [columnId, fields] of Object.entries(
      BRANCH_COLUMN_WIRE_FIELDS
    )) {
      if (patchableColumnIds.has(columnId)) {
        continue;
      }
      for (const field of fields) {
        const classification = BRANCH_ROW_FIELD_EDIT[field];
        expect(
          BRANCH_PATCH_FIELD_VALUES.has(classification),
          `column ${columnId} field ${field} resolved to a PATCH field (${classification})`
        ).toBe(false);
      }
    }
  });
});

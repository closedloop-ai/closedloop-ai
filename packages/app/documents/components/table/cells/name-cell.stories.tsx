import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentStatus } from "@repo/api/src/types/document";
import { GitHubPRState } from "@repo/api/src/types/github";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  RowEditContext,
  type RowEditHandlers,
} from "@repo/app/documents/components/table/row-edit-context";
import { LabelledStates } from "@repo/app/shared/storybook/story-states";
import {
  makeArtifact,
  makeRawArtifact,
} from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { NameCell } from "./name-cell";

const meta = {
  title: "Composites v1.0/Documents/Name Cell",
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const DOCUMENT_ROW: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({
    id: "artifact-vendor-filters",
    title: "Vendor Directory Search Filters",
    slug: "PRD-482",
    status: DocumentStatus.InReview,
  }),
};

const EDITABLE: RowEditHandlers = {
  onUpdateStatus: () => undefined,
};

export const DocumentRow: Story = {
  render: () => (
    <LabelledStates
      rows={[
        [
          "Status tooltip",
          withEditContext(
            <NameCell
              isSelected={false}
              item={DOCUMENT_ROW}
              showCheckbox={false}
            />,
            {}
          ),
        ],
        [
          "Status menu",
          withEditContext(
            <NameCell
              href="/prd-482"
              isSelected={false}
              item={DOCUMENT_ROW}
              showCheckbox={false}
            />,
            EDITABLE
          ),
        ],
      ]}
    />
  ),
};

const PROJECT_ROW: DocumentRowItem = {
  kind: "project",
  data: makeProject({
    id: "project-vendor-directory",
    name: "Vendor Directory Refresh",
    slug: "PRO-14",
    completionPercentage: 62,
  }),
};

const EMPTY_PROJECT_ROW: DocumentRowItem = {
  kind: "project",
  data: makeProject({
    id: "project-onboarding-kit",
    name: "New Client Onboarding Kit",
    slug: "PRO-21",
    completionPercentage: 0,
    completionPopulationEmpty: true,
  }),
};

export const ProjectRow: Story = {
  render: () => (
    <LabelledStates
      rows={[
        [
          "Populated",
          <NameCell
            href="/pro-14"
            isSelected={false}
            item={PROJECT_ROW}
            key="populated"
            showCheckbox={false}
          />,
        ],
        [
          "Empty population",
          <NameCell
            isSelected={false}
            item={EMPTY_PROJECT_ROW}
            key="empty"
            showCheckbox={false}
          />,
        ],
      ]}
    />
  ),
};

const BRANCH_ROW: DocumentRowItem = {
  kind: "branch",
  data: makeRawArtifact(ArtifactType.Branch, {
    id: "branch-invoice-export",
    name: "Fix invoice PDF export truncation",
    status: GitHubPRState.Open,
  }),
};

const RUNNING_SESSION_ROW: DocumentRowItem = {
  kind: "session",
  data: makeRawArtifact(ArtifactType.Session, {
    id: "session-onboarding-copy",
    name: "Regenerate onboarding email copy",
    status: SESSION_STATUS.ACTIVE,
  }),
};

const INACTIVE_SESSION_ROW: DocumentRowItem = {
  kind: "session",
  data: makeRawArtifact(ArtifactType.Session, {
    id: "session-backup-verification",
    name: "Nightly backup verification",
    status: SESSION_STATUS.INACTIVE,
  }),
};

const ERROR_SESSION_ROW: DocumentRowItem = {
  kind: "session",
  data: makeRawArtifact(ArtifactType.Session, {
    id: "session-search-index-rebuild",
    name: "Rebuild search index",
    status: SESSION_STATUS.ERROR,
  }),
};

const MERGED_BRANCH_ROW: DocumentRowItem = {
  kind: "branch",
  data: makeRawArtifact(ArtifactType.Branch, {
    id: "branch-tenant-id-column",
    name: "Add tenant_id column to invoices",
    status: GitHubPRState.Merged,
  }),
};

const CLOSED_BRANCH_ROW: DocumentRowItem = {
  kind: "branch",
  data: makeRawArtifact(ArtifactType.Branch, {
    id: "branch-legacy-webhook-cleanup",
    name: "Remove legacy webhook handler",
    status: GitHubPRState.Closed,
  }),
};

export const ArtifactRow: Story = {
  render: () => (
    <LabelledStates
      rows={[
        [
          "Branch, open",
          <NameCell
            href="/branches/branch-invoice-export"
            isSelected={false}
            item={BRANCH_ROW}
            key="branch"
            showCheckbox={false}
          />,
        ],
        [
          "Branch, merged",
          <NameCell
            isSelected={false}
            item={MERGED_BRANCH_ROW}
            key="branch-merged"
            showCheckbox={false}
          />,
        ],
        [
          "Branch, closed",
          <NameCell
            isSelected={false}
            item={CLOSED_BRANCH_ROW}
            key="branch-closed"
            showCheckbox={false}
          />,
        ],
        [
          "Session, running",
          <NameCell
            isSelected={false}
            item={RUNNING_SESSION_ROW}
            key="running"
            showCheckbox={false}
          />,
        ],
        [
          "Session, completed",
          <NameCell
            isSelected={false}
            item={INACTIVE_SESSION_ROW}
            key="completed"
            showCheckbox={false}
          />,
        ],
        [
          "Session, failed",
          <NameCell
            isSelected={false}
            item={ERROR_SESSION_ROW}
            key="failed"
            showCheckbox={false}
          />,
        ],
      ]}
    />
  ),
};

export const Selection: Story = {
  render: () => (
    <LabelledStates
      rows={[
        [
          "Unselected, select mode",
          <NameCell
            isSelected={false}
            item={DOCUMENT_ROW}
            key="unselected"
            onSelectionChange={() => undefined}
            selectMode
            showCheckbox
          />,
        ],
        [
          "Selected",
          <NameCell
            isSelected
            item={DOCUMENT_ROW}
            key="selected"
            onSelectionChange={() => undefined}
            showCheckbox
          />,
        ],
      ]}
    />
  ),
};

export const Hierarchy: Story = {
  render: () => (
    <LabelledStates
      rows={[
        [
          "Collapsed",
          <NameCell
            isExpanded={false}
            isSelected={false}
            item={DOCUMENT_ROW}
            key="collapsed"
            onToggleExpand={() => undefined}
            showCheckbox={false}
          />,
        ],
        [
          "Expanded",
          <NameCell
            isExpanded
            isSelected={false}
            item={DOCUMENT_ROW}
            key="expanded"
            onToggleExpand={() => undefined}
            showCheckbox={false}
          />,
        ],
        [
          "Indented child",
          <NameCell
            indentDepth={1}
            isSelected={false}
            item={DOCUMENT_ROW}
            key="indented"
            showCheckbox={false}
          />,
        ],
      ]}
    />
  ),
};

function withEditContext(
  cell: ReactNode,
  handlers: RowEditHandlers
): ReactNode {
  return (
    <RowEditContext.Provider value={handlers}>{cell}</RowEditContext.Provider>
  );
}

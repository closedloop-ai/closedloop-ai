import { DocumentType } from "@repo/api/src/types/document";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { RowEditContext } from "@repo/app/documents/components/table/row-edit-context";
import { LabelledStates } from "@repo/app/shared/storybook/story-states";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { ParentCell, ProjectCell, TypeCell, UpdatedCell } from "./static-cells";

const meta = {
  title: "Primitives v1.0/Data Display/Tables/Static Cells",
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const PRD_ROW: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({ title: "Artifact cell primitives" }),
};

const PLAN_ROW: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({
    id: "artifact-2",
    title: "Cell convergence plan",
    type: DocumentType.ImplementationPlan,
  }),
};

const FEATURE_ROW: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({
    id: "artifact-3",
    title: "Story the cell layer",
    type: DocumentType.Feature,
  }),
};

const PROJECT_ROW: DocumentRowItem = {
  kind: "project",
  data: makeProject({ name: "Apollo" }),
};

const TEAMLESS_PROJECT_ROW: DocumentRowItem = {
  kind: "project",
  data: makeProject({ name: "Apollo (no team)", teams: [] }),
};

export const Type: Story = {
  render: () => (
    <CellRow>
      <TypeCell item={PRD_ROW} />
      <TypeCell item={PLAN_ROW} />
      <TypeCell item={FEATURE_ROW} />
    </CellRow>
  ),
};

export const Parent: Story = {
  render: () => (
    <LabelledStates
      rows={[
        [
          "Linked",
          <RowEditContext.Provider
            key="linked"
            value={{
              parentHref: "/artifacts/parent-prd",
              parentTitle: "Parent PRD",
            }}
          >
            <ParentCell item={PRD_ROW} />
          </RowEditContext.Provider>,
        ],
        [
          "No route",
          <RowEditContext.Provider
            key="unlinked"
            value={{ parentHref: null, parentTitle: "Parent PRD" }}
          >
            <ParentCell item={PRD_ROW} />
          </RowEditContext.Provider>,
        ],
        [
          "No parent",
          <RowEditContext.Provider key="none" value={{}}>
            <ParentCell item={PRD_ROW} />
          </RowEditContext.Provider>,
        ],
      ]}
    />
  ),
};

export const Project: Story = {
  render: () => (
    <LabelledStates
      rows={[
        ["With a team", <ProjectCell item={PROJECT_ROW} key="team" />],
        ["No team", <ProjectCell item={TEAMLESS_PROJECT_ROW} key="teamless" />],
        [
          "Document's project",
          <ProjectCell item={PRD_ROW} key="from-document" />,
        ],
      ]}
    />
  ),
};

export const Updated: Story = {
  render: () => (
    <LabelledStates
      rows={[
        [
          "Minutes",
          <UpdatedCell item={rowUpdatedMinutesAgo(4)} key="minutes" />,
        ],
        ["Hours", <UpdatedCell item={rowUpdatedMinutesAgo(180)} key="hours" />],
        ["Days", <UpdatedCell item={rowUpdatedMinutesAgo(4320)} key="days" />],
      ]}
    />
  ),
};

const MINUTE_MS = 60_000;

function rowUpdatedMinutesAgo(minutes: number): DocumentRowItem {
  return {
    kind: "document",
    data: makeArtifact({
      updatedAt: new Date(Date.now() - minutes * MINUTE_MS),
    }),
  };
}

function CellRow({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="flex items-center border-y">{children}</div>;
}

import { ArtifactType } from "@repo/api/src/types/artifact";
import type { Meta, StoryObj } from "@storybook/react";
import type { FixtureRoute } from "../../shared/storybook/fixture-fetch";
import { BranchProjectValue } from "./branch-project-value";

const ARTIFACT_ID = "33333333-3333-4333-8333-333333333331";
const PROJECT_ID = "44444444-4444-4444-8444-444444444441";

const projectRoutes: FixtureRoute[] = [
  {
    method: "GET",
    path: "/projects",
    respond: () => [
      { id: PROJECT_ID, name: "Desktop MLP", slug: "PRO-1" },
      {
        id: "44444444-4444-4444-8444-444444444442",
        name: "Branches",
        slug: "PRO-2",
      },
    ],
  },
  {
    method: "POST",
    path: "/artifact-links/batch-move",
    respond: () => ({
      movedArtifacts: [{ id: ARTIFACT_ID, type: ArtifactType.Branch }],
    }),
  },
];

const meta: Meta<typeof BranchProjectValue> = {
  title: "Primitives v1.0/Data Display/Branch Project Value",
  component: BranchProjectValue,
  tags: ["deprecated", "autodocs"],
  parameters: { appCore: { apiRoutes: projectRoutes }, layout: "centered" },
  argTypes: {
    readOnly: {
      control: "boolean",
      description: "The host locked this viewer out; renders the name alone.",
    },
    projectName: { control: "text" },
    projectId: {
      control: "inline-radio",
      options: [PROJECT_ID, null],
      description: "`null` is a branch filed into no project.",
    },
    artifactId: {
      control: "inline-radio",
      options: [ARTIFACT_ID, null],
      description:
        "`null` is a producer that omitted `artifactId`; `batch-move` has nothing to write against, so no picker is offered.",
    },
  },
  args: {
    artifactId: ARTIFACT_ID,
    projectId: PROJECT_ID,
    projectName: "Desktop MLP",
    readOnly: false,
  },
};

export default meta;

type Story = StoryObj<typeof meta>;

export const Filed: Story = {};

export const Unfiled: Story = {
  args: { projectId: null, projectName: null },
};

export const ReadOnly: Story = {
  args: { readOnly: true },
};

export const ReadOnlyUnfiled: Story = {
  args: { projectId: null, projectName: null, readOnly: true },
};

export const NoArtifactId: Story = {
  args: { artifactId: null },
};

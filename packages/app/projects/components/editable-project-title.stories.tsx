import type { Meta, StoryObj } from "@storybook/react";
import type { FixtureRoute } from "../../shared/storybook/fixture-fetch";
import { EditableProjectTitle } from "./editable-project-title";

const PROJECT_ID = "01PROJECT000000000000000";

const projectRoutes: FixtureRoute[] = [
  {
    method: "PUT",
    path: "/projects/*",
    respond: () => ({ id: PROJECT_ID, slug: "q3-roadmap", teams: [] }),
  },
];

const meta: Meta<typeof EditableProjectTitle> = {
  title: "Composites v1.0/Projects/Editable Project Title",
  component: EditableProjectTitle,
  tags: ["deprecated", "autodocs"],
  parameters: { appCore: { apiRoutes: projectRoutes } },
  args: {
    projectId: PROJECT_ID,
    initialTitle: "Q3 Roadmap",
  },
};

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Untitled: Story = {
  args: { initialTitle: "" },
};

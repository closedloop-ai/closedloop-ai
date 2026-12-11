import type { Meta, StoryObj } from "@storybook/react";
import type { FixtureRoute } from "../../shared/storybook/fixture-fetch";
import { EditableProjectDescription } from "./editable-project-description";

const PROJECT_ID = "01PROJECT000000000000000";

const projectRoutes: FixtureRoute[] = [
  {
    method: "PUT",
    path: "/projects/*",
    respond: () => ({ id: PROJECT_ID, slug: "q3-roadmap", teams: [] }),
  },
];

const meta: Meta<typeof EditableProjectDescription> = {
  title: "Composites v1.0/Projects/Editable Project Description",
  component: EditableProjectDescription,
  tags: ["deprecated", "autodocs"],
  parameters: { appCore: { apiRoutes: projectRoutes } },
  args: {
    projectId: PROJECT_ID,
    initialDescription: "Weekly planning and delivery tracking for the team.",
  },
};

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Empty: Story = {
  args: { initialDescription: "" },
};

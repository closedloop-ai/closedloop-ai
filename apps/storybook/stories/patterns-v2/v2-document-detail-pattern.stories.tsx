import type { Meta, StoryObj } from "@storybook/react";
import { DocumentFamilyCanvas } from "./document-family-detail-layout";
import { documentFamilyDetailStories } from "./document-family-detail-pattern-stories";

const stories = documentFamilyDetailStories(DocumentFamilyCanvas.Document);

const meta = {
  ...stories.meta,
  title: "Patterns/Artifacts/Documents/Document Detail",
  tags: ["preview"],
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = stories.Default;

export const SessionsTab: Story = stories.SessionsTab;

export const DetailsTab: Story = stories.DetailsTab;

export const ActivityTab: Story = stories.ActivityTab;

export const Dark: Story = stories.Dark;

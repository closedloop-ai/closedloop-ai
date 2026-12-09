import type { Meta, StoryObj } from "@storybook/react";
import {
  documentDetailActivityTab,
  documentDetailDark,
  documentDetailDefault,
  documentDetailDetailsTab,
  documentDetailPatternMeta,
  documentDetailSessionsTab,
} from "./document-detail-pattern-stories";

const meta = {
  ...documentDetailPatternMeta,
  title: "Patterns/Other Pages/Implementation Plans/Plan Detail",
  tags: ["stable"],
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = documentDetailDefault;

export const SessionsTab: Story = documentDetailSessionsTab;

export const DetailsTab: Story = documentDetailDetailsTab;

export const ActivityTab: Story = documentDetailActivityTab;

export const Dark: Story = documentDetailDark;

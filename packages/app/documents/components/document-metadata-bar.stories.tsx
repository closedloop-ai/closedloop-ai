import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import type { Meta, StoryObj } from "@storybook/react";
import {
  DocumentMetadataBar,
  type DocumentMetadataBarView,
} from "./document-metadata-bar";

const TEAM_MEMBERS: User[] = [
  { id: "user-1", name: "Ada Lovelace", email: "ada@example.com" },
  { id: "user-2", name: "Grace Hopper", email: "grace@example.com" },
];

const POPULATED_METADATA: DocumentMetadataBarView = {
  assignee: TEAM_MEMBERS[0],
  handleAssigneeChange: () => undefined,
  handlePriorityChange: () => undefined,
  handleStatusChange: () => undefined,
  priority: Priority.High,
  status: DocumentStatus.InReview,
  teamMembers: TEAM_MEMBERS,
};

const EMPTY_METADATA: DocumentMetadataBarView = {
  assignee: null,
  handleAssigneeChange: () => undefined,
  handlePriorityChange: () => undefined,
  handleStatusChange: () => undefined,
  priority: null,
  status: DocumentStatus.Draft,
  teamMembers: TEAM_MEMBERS,
};

const meta = {
  title: "Composites v1.0/Documents/Document Metadata Bar",
  component: DocumentMetadataBar,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "padded",
  },
  args: {
    documentId: "artifact-482",
    documentType: DocumentType.Prd,
    metadata: POPULATED_METADATA,
  },
} satisfies Meta<typeof DocumentMetadataBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Populated: Story = {};

export const Empty: Story = {
  args: {
    metadata: EMPTY_METADATA,
  },
};

import {
  SESSION_LINKED_ISSUES_OVERFLOW_TEST_ID,
  type SessionLinkedEntityChip,
} from "@repo/app/agents/lib/session-linked-entity-chips";
import type { Meta, StoryObj } from "@storybook/react";
import { TicketIcon } from "lucide-react";
import { SessionLinkedChipsCell } from "./session-linked-chips-cell";

const meta: Meta<typeof SessionLinkedChipsCell> = {
  component: SessionLinkedChipsCell,
  title: "Composites v1.0/Sessions/Session Linked Chips Cell",
  tags: ["deprecated"],
};

export default meta;

type Story = StoryObj<typeof SessionLinkedChipsCell>;

function issueChip(
  slug: string,
  title: string | null = null
): SessionLinkedEntityChip {
  return { key: slug, label: slug, href: `/acme/issues/${slug}`, title };
}

const TICKET_ICON = <TicketIcon aria-hidden />;

export const LinkedIssues: Story = {
  args: {
    chips: [
      issueChip("FEA-4209", "Project(s) column on the Sessions table"),
      issueChip("FEA-4210"),
    ],
    icon: TICKET_ICON,
    overflowNoun: "issue",
    testId: SESSION_LINKED_ISSUES_OVERFLOW_TEST_ID,
  },
};

export const OverflowingIssues: Story = {
  args: {
    ...LinkedIssues.args,
    chips: Array.from({ length: 8 }, (_unused, index) =>
      issueChip(`FEA-${4200 + index}`)
    ),
  },
};

export const UncappedForCardFallback: Story = {
  args: { ...OverflowingIssues.args, uncapped: true },
};

export const UnresolvableDestination: Story = {
  args: {
    ...LinkedIssues.args,
    chips: [{ key: "artifact-1", label: "FEA-654", href: null, title: null }],
  },
};

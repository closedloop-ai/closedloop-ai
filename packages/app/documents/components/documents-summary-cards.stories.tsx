import type { DocumentListSummary } from "@repo/api/src/types/document-list-summary";
import type { Meta, StoryObj } from "@storybook/react";
import { DocumentsSummaryUnavailableReason } from "../lib/documents-summary-cards";
import { DocumentsSummaryCards } from "./documents-summary-cards";

const SUMMARY: DocumentListSummary = {
  total: 1234,
  producedByAgentSessions: 817,
  updatedInWindow: 46,
  neverEdited: 213,
  windowDays: 7,
};

const meta = {
  title: "Composites v1.0/Documents/Documents Summary Cards",
  tags: ["deprecated"],
  component: DocumentsSummaryCards,
  parameters: { layout: "padded" },
  args: {
    isLoading: false,
    summary: SUMMARY,
    unavailableReason: undefined,
  },
} satisfies Meta<typeof DocumentsSummaryCards>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Settled: Story = {};

export const TrueZero: Story = {
  args: {
    summary: {
      total: 0,
      producedByAgentSessions: 0,
      updatedInWindow: 0,
      neverEdited: 0,
      windowDays: 7,
    },
  },
};

export const Loading: Story = {
  args: { isLoading: true, summary: undefined },
};

export const ReadFailed: Story = {
  args: {
    summary: undefined,
    unavailableReason: DocumentsSummaryUnavailableReason.ReadFailed,
  },
};

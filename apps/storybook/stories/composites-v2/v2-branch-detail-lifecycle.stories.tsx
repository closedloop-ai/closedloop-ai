import { BRANCH_CARD_LABEL } from "@repo/app/branches/components/detail/branch-lifecycle-cards";
import {
  BRANCH_OUTCOME_LIKELY_TO_LAND,
  BRANCH_OUTCOME_NOT_ENOUGH_INFO,
  BRANCH_OUTCOME_SESSION_RUNNING,
  BRANCH_OUTCOME_WONT_GO_STALE,
  BranchExpectedOutcomeKind,
} from "@repo/app/branches/components/detail/branch-lifecycle-outcome";
import { BranchLifecycleState } from "@repo/app/branches/components/detail-design/branch-lifecycle-design-fixtures";
import { BRANCH_OUTCOME_EVIDENCE_ABSENT } from "@repo/app/branches/lib/branch-outcome-copy";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import { BranchLifecycleReviewPage } from "./v2-branch-lifecycle-brief";

// No controls: each story is one fixture moment of the same branch, chosen by name.

const LEAD_TIME = /^Lead time for change$/;
const ABANDONMENT = /^Abandonment Duration$/;
const NO_PULL_REQUEST = /^No pull request opened yet/;
const CLOSED_PULL_REQUEST_OPTION = /#10141/;
const CHECKS_AND_REVIEW = /^Checks & review$/;
const MERGED = /^Merged$/;
const CLOSED = /^Closed$/;
const RUNNING = /^Running$/;
const STALE = /^Stale$/;
const IN_PROGRESS = /^In progress$/;
const VIEW_ON_GITHUB = /^View on GitHub/;
const PULL_REQUEST_BADGE = /^#10141$/;
const MERGED_PULL_REQUEST_BADGE = /^#10168$/;
const PULL_REQUEST_SELECTOR = { name: "Pull request" } as const;
const MAIN_MODEL = "tokens · Opus 5.5";
const COUNTDOWN = /goes stale in/i;
const BADGE_SELECTOR = '[data-slot="badge"]';
const OUTCOME_LINE_COLOUR = "text-foreground";
const STALE_FOR_3D_4H = /3d 4h/;
const LAST_ACTIVITY_CLAUSE = /last activity/i;
const MERGE_DATE = /Nov 18/;
const EVIDENCE_UNAVAILABLE = /Evidence is unavailable/;

const meta = {
  title: "Composites/Artifacts/Branches/Branch Detail/Lifecycle Design",
  tags: ["experimental"],
  render: (args) => <BranchLifecycleReviewPage {...args} />,
  args: { state: BranchLifecycleState.InProgress },
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta<typeof BranchLifecycleReviewPage>;
export default meta;
type Story = StoryObj<typeof meta>;

export const InProgress: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectMark(canvas, RUNNING);
    await expect(outcome(canvasElement)).toHaveTextContent(
      `${BRANCH_OUTCOME_SESSION_RUNNING} · ${BRANCH_OUTCOME_WONT_GO_STALE}`
    );
    await expect(
      state(canvas).getByRole("link", { name: VIEW_ON_GITHUB })
    ).toHaveAttribute(
      "href",
      "https://github.com/closedloop-ai/closedloop-ai/tree/refactor%2Fiss-5143-remove-timestamp-format-heal"
    );
    await expectCards(canvas, [
      BRANCH_CARD_LABEL.SpendSoFar,
      BRANCH_CARD_LABEL.Tokens,
      BRANCH_CARD_LABEL.BranchAge,
      BRANCH_CARD_LABEL.LastActivity,
    ]);
    await expect(canvas.getByText(MAIN_MODEL)).toBeVisible();
    await expect(canvas.queryByText(EVIDENCE_UNAVAILABLE)).toBeNull();
    await expect(canvas.getByText("ISS-5143")).toBeVisible();
    await expect(canvas.getAllByText(NO_PULL_REQUEST)).toHaveLength(1);
    await expect(canvas.queryByText(LEAD_TIME)).toBeNull();
    await expect(canvas.queryByText(ABANDONMENT)).toBeNull();
    await expect(canvas.queryByText("Unavailable")).toBeNull();
  },
};

export const Stale: Story = {
  args: { state: BranchLifecycleState.Stale },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectMark(canvas, STALE);
    await expect(canvasElement.querySelector("[data-outcome]")).toBeNull();
    await expect(
      state(canvas).getByRole("link", { name: PULL_REQUEST_BADGE })
    ).toBeVisible();
    await expect(state(canvas).getByText(STALE_FOR_3D_4H)).toBeVisible();
    await expect(state(canvas).queryByText(LAST_ACTIVITY_CLAUSE)).toBeNull();
    await expectCards(canvas, [
      BRANCH_CARD_LABEL.PotentiallyWasted,
      BRANCH_CARD_LABEL.Tokens,
      BRANCH_CARD_LABEL.BranchAge,
      BRANCH_CARD_LABEL.LastActivity,
    ]);
    await expect(canvas.queryByText(RUNNING)).toBeNull();
    await expect(
      canvas
        .queryAllByText(LEAD_TIME)
        .every((heading) => heading.closest("[hidden]") !== null)
    ).toBe(true);
    await expect(canvas.queryByText(ABANDONMENT)).toBeNull();
    await expect(canvas.queryByText(EVIDENCE_UNAVAILABLE)).toBeNull();
  },
};

export const LikelyToLand: Story = {
  args: { state: BranchLifecycleState.LikelyToLand },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectMark(canvas, IN_PROGRESS);
    await expect(outcome(canvasElement)).toHaveTextContent(
      BRANCH_OUTCOME_LIKELY_TO_LAND
    );
    await expect(outcome(canvasElement)).toHaveClass(OUTCOME_LINE_COLOUR);
    await expect(
      state(canvas).getByRole("link", { name: PULL_REQUEST_BADGE })
    ).toHaveAttribute(
      "href",
      "https://github.com/closedloop-ai/closedloop-ai/pull/10141"
    );
    await expect(canvas.queryByText(STALE)).toBeNull();
    await expect(
      canvas
        .queryAllByText(LEAD_TIME)
        .every((heading) => heading.closest("[hidden]") !== null)
    ).toBe(true);
  },
};

export const AtRiskOfGoingStale: Story = {
  args: { state: BranchLifecycleState.AtRiskOfGoingStale },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectMark(canvas, IN_PROGRESS);
    await expect(outcome(canvasElement)).toHaveTextContent(
      "Changes requested · goes stale in 12 hours without activity"
    );
    await expect(canvas.queryByText(STALE)).toBeNull();
    await expect(
      canvas.queryByText(BRANCH_CARD_LABEL.PotentiallyWasted)
    ).toBeNull();
  },
};

export const SessionRunningQuiet: Story = {
  args: { state: BranchLifecycleState.SessionRunningQuiet },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectMark(canvas, RUNNING);
    await expect(outcome(canvasElement)).toHaveTextContent(
      `${BRANCH_OUTCOME_SESSION_RUNNING} · no activity in 4 days`
    );
    await expect(outcome(canvasElement)).toHaveAttribute(
      "data-outcome",
      BranchExpectedOutcomeKind.AtRisk
    );
    await expect(outcome(canvasElement)).toHaveClass(OUTCOME_LINE_COLOUR);
    await expect(outcome(canvasElement)).not.toHaveClass("text-warning");
    await expect(canvas.queryByText(COUNTDOWN)).toBeNull();
    await expect(canvas.queryByText(BRANCH_OUTCOME_NOT_ENOUGH_INFO)).toBeNull();
    await expect(canvas.queryByText(STALE)).toBeNull();
    await expectCards(canvas, [
      BRANCH_CARD_LABEL.SpendSoFar,
      BRANCH_CARD_LABEL.Tokens,
      BRANCH_CARD_LABEL.BranchAge,
      BRANCH_CARD_LABEL.LastActivity,
    ]);
  },
};

export const NotEnoughInfo: Story = {
  args: { state: BranchLifecycleState.NotEnoughInfo },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectMark(canvas, IN_PROGRESS);
    await expect(state(canvas).queryByText(RUNNING)).toBeNull();
    await expect(outcome(canvasElement)).toHaveTextContent(
      BRANCH_OUTCOME_NOT_ENOUGH_INFO
    );
    await expect(
      canvas.getAllByText(BRANCH_CARD_LABEL.LastActivity)
    ).toHaveLength(1);
  },
};

export const Merged: Story = {
  args: { state: BranchLifecycleState.Merged },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectCards(canvas, [
      BRANCH_CARD_LABEL.CompletedCost,
      BRANCH_CARD_LABEL.Tokens,
      BRANCH_CARD_LABEL.LeadTime,
      BRANCH_CARD_LABEL.LastActivity,
    ]);
    await expect(canvas.getByText(MAIN_MODEL)).toBeVisible();
    await expect(canvasElement.querySelector("[data-outcome]")).toBeNull();
    await expect(state(canvas).queryByText(MERGE_DATE)).toBeNull();
    await expect(
      canvas.queryByRole("combobox", PULL_REQUEST_SELECTOR)
    ).toBeNull();
    await expect(canvas.getAllByText(LEAD_TIME)).toHaveLength(1);
    await expect(canvas.queryByText(ABANDONMENT)).toBeNull();
    await expect(canvas.queryByText(RUNNING)).toBeNull();
    await expect(canvas.queryByText(EVIDENCE_UNAVAILABLE)).toBeNull();
  },
};

export const PullRequestHistoryUnavailable: Story = {
  args: { state: BranchLifecycleState.PullRequestHistoryUnavailable },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectMark(canvas, RUNNING);
    await expect(
      canvas.getByText("Pull request history isn't available yet.")
    ).toBeVisible();
    await expect(canvas.queryByText(NO_PULL_REQUEST)).toBeNull();
  },
};

export const DraftPullRequest: Story = {
  args: { state: BranchLifecycleState.Draft },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectMark(canvas, RUNNING);
    await expect(outcome(canvasElement)).toHaveTextContent(
      `${BRANCH_OUTCOME_SESSION_RUNNING} · draft PR`
    );
    await expect(
      canvas
        .queryAllByText(LEAD_TIME)
        .every((heading) => heading.closest("[hidden]") !== null)
    ).toBe(true);
    await expect(canvas.queryByText(BRANCH_CARD_LABEL.LeadTime)).toBeNull();
    await expect(canvas.queryByText(ABANDONMENT)).toBeNull();
  },
};

export const MergedEvidenceUnavailable: Story = {
  args: { state: BranchLifecycleState.MergedEvidenceUnavailable },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(BRANCH_CARD_LABEL.CompletedCost)
    ).toBeVisible();
    await expect(canvas.queryByText(ABANDONMENT)).toBeNull();
    await expect(canvas.getAllByText(BRANCH_CARD_LABEL.LeadTime)).toHaveLength(
      1
    );
    await expect(canvas.getAllByText(LEAD_TIME)).toHaveLength(1);
    await expect(canvas.queryByText(EVIDENCE_UNAVAILABLE)).toBeNull();
    await expect(
      canvas.getByText(BRANCH_OUTCOME_EVIDENCE_ABSENT)
    ).toBeVisible();
  },
};

export const ClosedWithoutMerge: Story = {
  args: { state: BranchLifecycleState.ClosedWithoutMerge },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expectMark(canvas, STALE);
    await expect(
      canvas.getAllByText(BRANCH_CARD_LABEL.PotentiallyWasted)
    ).toHaveLength(1);
    await expect(canvas.getAllByText(ABANDONMENT)).toHaveLength(1);
    await expect(canvas.queryByText(LEAD_TIME)).toBeNull();
  },
};

export const MultiplePullRequests: Story = {
  args: { state: BranchLifecycleState.MultiplePullRequests },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(BRANCH_CARD_LABEL.CompletedCost)
    ).toBeVisible();
    await expect(canvas.getAllByText(BRANCH_CARD_LABEL.LeadTime)).toHaveLength(
      1
    );
    await expect(canvas.getAllByText(LEAD_TIME)).toHaveLength(1);
    await expect(checksAndReview(canvas).getByText(MERGED)).toBeVisible();
    await userEvent.click(canvas.getByRole("combobox", PULL_REQUEST_SELECTOR));
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await body.findByRole("option", { name: CLOSED_PULL_REQUEST_OPTION })
    );
    await expect(
      await canvas.findByText(BRANCH_CARD_LABEL.BranchAge)
    ).toBeVisible();
    await expect(canvas.getAllByText(ABANDONMENT)).toHaveLength(1);
    await expect(canvas.queryByText(LEAD_TIME)).toBeNull();
    await expect(canvas.queryByText(BRANCH_CARD_LABEL.LeadTime)).toBeNull();
    await expect(checksAndReview(canvas).getByText(CLOSED)).toBeVisible();
    await expect(checksAndReview(canvas).queryByText(MERGED)).toBeNull();
    await expectMark(canvas, MERGED);
    await expect(
      state(canvas).getByRole("link", { name: MERGED_PULL_REQUEST_BADGE })
    ).toBeVisible();
    await expect(
      canvas.getByText(BRANCH_CARD_LABEL.CompletedCost)
    ).toBeVisible();
  },
};

export const Dark: Story = {
  args: { state: BranchLifecycleState.MultiplePullRequests },
  globals: { theme: "dark" },
};

async function expectMark(canvas: ReturnType<typeof within>, word: RegExp) {
  const mark = state(canvas).getByText(word);
  await expect(mark).toBeVisible();
  await expect(mark.closest(BADGE_SELECTOR)).toBeNull();
}

async function expectCards(
  canvas: ReturnType<typeof within>,
  labels: readonly string[]
) {
  const found = labels.map((label) => canvas.getByText(label));
  for (const [index, card] of found.entries()) {
    await expect(card).toBeVisible();
    const next = found[index + 1];
    if (next) {
      await expect(card.compareDocumentPosition(next)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      );
    }
  }
}

function state(canvas: ReturnType<typeof within>) {
  return within(canvas.getByRole("region", { name: "Branch state" }));
}

function outcome(canvasElement: HTMLElement) {
  const line = canvasElement.querySelector("[data-outcome]");
  if (!line) {
    throw new Error("Expected outcome not rendered");
  }
  return line;
}

function checksAndReview(canvas: ReturnType<typeof within>) {
  const section = canvas.getByText(CHECKS_AND_REVIEW).closest("section");
  if (!section) {
    throw new Error("Checks & review section not rendered");
  }
  return within(section);
}

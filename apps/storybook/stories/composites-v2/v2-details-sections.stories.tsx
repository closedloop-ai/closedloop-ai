import {
  type DetailsTabConfig,
  DetailsTabFieldId,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { DetailsTabFrame, detailsTabFixtureConfig } from "./v2-details-tab";

const meta = {
  title: "Composites/Shared/Artifact Detail/Details Sections",
  tags: ["stable"],
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function onlyRows(
  config: DetailsTabConfig,
  ids: readonly string[],
  linked: DetailsTabConfig["base"]["linked"] = []
): DetailsTabConfig {
  return {
    ...config,
    base: {
      ...config.base,
      core: config.base.core.filter((field) => ids.includes(field.id)),
      customFields: [],
      linked,
    },
  };
}

const F = DetailsTabFieldId;
const EDIT_OWNER = /^Edit owner/;
const EDIT_CREATED_BY = /^Edit created by/;

export const CommonFields: Story = {
  render: () => {
    const config = detailsTabFixtureConfig("document");
    return (
      <DetailsTabFrame
        config={onlyRows(
          config,
          config.base.core
            .map((field) => field.id)
            .filter((id) => id !== F.CurrentVersion)
        )}
      />
    );
  },
};

export const Editability: Story = {
  render: () => (
    <DetailsTabFrame
      config={onlyRows(detailsTabFixtureConfig("document"), [
        F.Owner,
        F.DueDate,
        F.Tags,
        F.CreatedBy,
        F.CreatedAt,
      ])}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: EDIT_OWNER })
    ).toBeVisible();
    await expect(canvasElement.querySelector(".lucide-pencil")).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: EDIT_CREATED_BY })
    ).toBeNull();
  },
};

export const SessionFields: Story = {
  render: () => {
    const config = detailsTabFixtureConfig("session");
    return (
      <DetailsTabFrame
        config={onlyRows(config, [
          F.SessionId,
          F.Autonomy,
          F.Harness,
          F.Model,
          F.Thread,
          F.AgentRole,
          F.FirstSkill,
          F.PromptSource,
          F.Sync,
          F.Started,
          F.LastActive,
          F.Duration,
          F.Repository,
          F.OtherRepositories,
          F.InputTokens,
          F.OutputTokens,
          F.CacheReadTokens,
          F.CacheWriteTokens,
          F.CacheWriteTtl,
          F.Cost,
          F.LocPerDollar,
          F.TurnCount,
          F.SubagentCount,
          F.ToolUseCount,
          F.SteerCount,
          F.ErrorCount,
        ])}
      />
    );
  },
};

export const BranchFields: Story = {
  render: () => {
    const config = detailsTabFixtureConfig("branch");
    return (
      <DetailsTabFrame
        config={onlyRows(config, [
          F.Repository,
          F.BaseBranch,
          F.HeadSha,
          F.Origin,
          F.Changes,
          F.FilesChanged,
          F.CommitCount,
          F.PullRequests,
          F.ReviewDecision,
          F.Reviewers,
          F.ChecksStatus,
          F.PrOpenedAt,
          F.Cost,
          F.LocPerDollar,
          F.InputTokens,
          F.OutputTokens,
          F.CacheReadTokens,
          F.CacheWriteTokens,
          F.LeadTime,
          F.IdleTime,
        ])}
      />
    );
  },
};

export const CustomFields: Story = {
  render: () => {
    const config = detailsTabFixtureConfig("document");
    return (
      <DetailsTabFrame
        config={{
          ...onlyRows(config, []),
          base: { ...config.base, core: [] },
        }}
      />
    );
  },
};

/**
 * Associated artifacts: a read-only list of direct links, one section per type
 * (ISS-12403), parents first within each. Every relationship a link can have
 * appears in the Document's list; each row states its artifact's Status and
 * Assignee, with no Relationship column (ISS-14863).
 */
export const AssociatedArtifacts: Story = {
  render: () => {
    const config = detailsTabFixtureConfig("document");
    return (
      <DetailsTabFrame config={onlyRows(config, [], config.base.linked)} />
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent)
    ).toEqual(["Documents", "Issues"]);
    const slugs = Array.from(
      canvasElement.querySelectorAll(
        '[data-details-group="associated"] .font-mono'
      )
    ).map((cell) => cell.textContent);
    await expect(slugs).toEqual([
      "PRD-0004",
      "PLN-0002",
      "PRD-0003",
      "ISS-0005",
      "ISS-0007",
      "ISS-0008",
      "ISS-0009",
    ]);
    await expect(canvas.getAllByText("Status")).toHaveLength(2);
    await expect(canvas.queryByText("Relationship")).toBeNull();
    await expect(canvas.getAllByText("Done")[0]).toBeVisible();
    await expect(canvas.getByText("Unassigned")).toBeVisible();
  },
};

export const AssociatedMultipleParents: Story = {
  render: () => {
    const config = detailsTabFixtureConfig("session");
    return (
      <DetailsTabFrame
        config={onlyRows(config, [F.Parent], config.base.linked)}
      />
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Parents")).toBeVisible();
    // The blocked issue nobody owns yet.
    await expect(canvas.getByText("Unassigned")).toBeVisible();
  },
};

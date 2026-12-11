import { Label } from "@repo/design-system/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/design-system/components/ui/select";
import { useState } from "react";
import { GitHubIssueMetadata } from "./github-issue-metadata";
import {
  GitHubSyncCommentDestination,
  type GitHubSyncCommentDestinationProps,
} from "./github-sync-comment-destination";
import {
  GitHubSyncConflict,
  type GitHubSyncConflictProps,
} from "./github-sync-conflict";
import {
  repositoryIssueDetailSnapshot,
  repositoryIssueSnapshots,
} from "./github-sync-issue-snapshots";
import {
  type GitHubPullRequestRelationship,
  GitHubSyncPullRequests,
  type GitHubSyncPullRequestsProps,
} from "./github-sync-pull-requests";
import {
  GitHubSyncSettings,
  type GitHubSyncSettingsProps,
} from "./github-sync-settings";

export function SettingsHost(args: GitHubSyncSettingsProps) {
  const [enabled, setEnabled] = useState(args.enabled);
  return (
    <GitHubSyncSettings
      {...args}
      enabled={enabled}
      onEnabledChange={(next) => {
        setEnabled(next);
        args.onEnabledChange(next);
      }}
    />
  );
}

export function DestinationHost(args: GitHubSyncCommentDestinationProps) {
  const [shared, setShared] = useState(args.shared);
  return (
    <GitHubSyncCommentDestination
      {...args}
      onSharedChange={(next) => {
        setShared(next);
        args.onSharedChange(next);
      }}
      shared={shared}
    />
  );
}

export function ConflictHost(args: GitHubSyncConflictProps) {
  const [selectedSide, setSelectedSide] = useState(args.selectedSide);
  const [open, setOpen] = useState(args.open);
  return (
    <GitHubSyncConflict
      {...args}
      onOpenChange={(next) => {
        setOpen(next);
        args.onOpenChange(next);
      }}
      onSideChange={(next) => {
        setSelectedSide(next);
        args.onSideChange(next);
      }}
      open={open}
      selectedSide={selectedSide}
    />
  );
}

export const issueRelationship = {
  provider: "github",
  href: repositoryIssueSnapshots[0].url,
  label: `closedloop-ai/closedloop-ai#${repositoryIssueSnapshots[0].number}`,
  state: "synced",
} as const;
export const repositoryReference = {
  id: "closedloop-ai/closedloop-ai",
  name: "closedloop-ai/closedloop-ai",
  href: "https://github.com/closedloop-ai/closedloop-ai",
};
export const projectReferences = [
  {
    id: "project-delivery",
    name: "Delivery",
    href: "https://github.com/orgs/closedloop/projects/7",
  },
  {
    id: "project-launch",
    name: "Launch",
    href: "https://github.com/orgs/closedloop/projects/12",
  },
];

export function RepositoryIssueMetadata({
  issue,
  stateLabel,
}: {
  issue: (typeof repositoryIssueSnapshots)[number];
  stateLabel: string;
}) {
  return (
    <div className="min-w-0 space-y-3">
      <h2 className="break-words font-medium">{issue.title}</h2>
      <div>
        <span className="text-muted-foreground text-sm">Labels</span>
        <ul className="flex flex-wrap gap-2 text-sm">
          {issue.labels.map((label) => (
            <li key={label.id}>{label.name}</li>
          ))}
        </ul>
      </div>
      <GitHubIssueMetadata
        metadata={{
          ...(issue.number === repositoryIssueDetailSnapshot.number
            ? repositoryIssueDetailSnapshot
            : {}),
          state: stateLabel,
          state_reason: issue.stateReason || null,
          user: issue.author,
          assignees: issue.assignees,
          milestone: issue.milestone,
          created_at: issue.createdAt,
          updated_at: issue.updatedAt,
          closed_at: issue.closedAt,
        }}
      />
    </div>
  );
}

export function ProjectTeamSelectorFixture() {
  const [selected, setSelected] = useState("");
  return (
    <div className="space-y-2">
      <Label htmlFor="github-project-team-fixture">Team</Label>
      <Select onValueChange={setSelected} value={selected}>
        <SelectTrigger aria-label="Team" id="github-project-team-fixture">
          <SelectValue placeholder="Select a team" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="closedloop">ClosedLoop</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

export function PullRequestsHost(args: GitHubSyncPullRequestsProps) {
  const [relationship, setRelationship] =
    useState<GitHubPullRequestRelationship>(args.relationship);
  return (
    <GitHubSyncPullRequests
      {...args}
      onRelationshipChange={(next) => {
        setRelationship(next);
        args.onRelationshipChange(next);
      }}
      relationship={relationship}
    />
  );
}

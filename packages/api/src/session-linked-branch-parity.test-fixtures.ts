export const LinkedBranchFixtureLinkKind = {
  WroteBranch: "wrote_branch",
  CommittedBranch: "committed_branch",
  WorkspaceBranch: "workspace_branch",
  AuthoredPullRequest: "authored_pull_request",
  ReviewedPullRequest: "reviewed_pull_request",
  ReferencedPullRequest: "referenced_pull_request",
} as const;
export type LinkedBranchFixtureLinkKind =
  (typeof LinkedBranchFixtureLinkKind)[keyof typeof LinkedBranchFixtureLinkKind];

export type LinkedBranchFixtureLink = {
  readonly id: string;
  readonly kind: LinkedBranchFixtureLinkKind;
  readonly branchName: string;
  readonly observedAt: string | null;
  readonly createdAt: string;
  readonly prNumber?: number;
};

export type LinkedBranchParityCase = {
  readonly name: string;
  readonly links: readonly LinkedBranchFixtureLink[];
  readonly expected: string | null;
  readonly desktopExpected?: string | null;
};

export const LINKED_BRANCH_FIXTURE_REPOSITORY = "acme/repo";
export const LINKED_BRANCH_FIXTURE_DEFAULT_BRANCH = "main";

const T1 = "2026-10-28T10:00:00.000Z";
const T2 = "2026-10-28T11:00:00.000Z";
const T3 = "2026-10-28T12:00:00.000Z";
const BATCH = "2026-10-28T13:00:00.000Z";

const K = LinkedBranchFixtureLinkKind;

export const LINKED_BRANCH_PARITY_CASES: readonly LinkedBranchParityCase[] = [
  {
    name: "an authored PR's head branch beats a branch written after it",
    links: [
      link("l-3", K.WroteBranch, "feat/a", T1),
      link("l-2", K.AuthoredPullRequest, "feat/a", T2, 1),
      link("l-1", K.WroteBranch, "feat/b", T3),
    ],
    expected: "feat/a",
  },
  {
    name: "a multi-PR session synced in one batch names the PR authored last",
    links: [
      link("l-2", K.AuthoredPullRequest, "feat/first-pr", T1, 1),
      link("l-1", K.AuthoredPullRequest, "feat/second-pr", T2, 2),
    ],
    expected: "feat/second-pr",
  },
  {
    name: "a referenced PR does not count as authored",
    links: [
      link("l-2", K.WroteBranch, "feat/written", T1),
      link("l-1", K.ReferencedPullRequest, "feat/someone-elses", T2, 7),
    ],
    expected: "feat/written",
  },
  {
    name: "with no PR, the branch written last",
    links: [
      link("l-2", K.WroteBranch, "feat/early", T1),
      link("l-1", K.WroteBranch, "feat/late", T2),
    ],
    expected: "feat/late",
  },
  {
    name: "with no authored PR, a written branch beats a PR reviewed after it",
    links: [
      link("l-2", K.WroteBranch, "feat/written", T1),
      link("l-1", K.ReviewedPullRequest, "feat/reviewed", T2, 9),
    ],
    expected: "feat/written",
  },
  {
    name: "with no authored PR and no write, a reviewed PR's head branch",
    links: [
      link("l-1", K.ReviewedPullRequest, "feat/reviewed", T1, 9),
      link("l-2", K.WorkspaceBranch, "feat/checked-out", T2),
    ],
    expected: "feat/reviewed",
  },
  {
    name: "a checkout and a referenced PR link no branch",
    links: [
      link("l-1", K.WorkspaceBranch, "feat/checked-out", T1),
      link("l-2", K.ReferencedPullRequest, "feat/someone-elses", T2, 7),
    ],
    expected: null,
  },
  {
    name: "written branches observed at one instant break on link id, highest last",
    links: [
      link("l-3", K.WroteBranch, "feat/3", T1),
      link("l-2", K.WroteBranch, "feat/2", T1),
      link("l-1", K.WroteBranch, "feat/1", T1),
    ],
    expected: "feat/3",
  },
  {
    name: "authored PRs observed at one instant break on link id, highest last",
    links: [
      link("l-2", K.AuthoredPullRequest, "feat/pr-2", T1, 2),
      link("l-1", K.AuthoredPullRequest, "feat/pr-1", T1, 1),
    ],
    expected: "feat/pr-2",
  },
  {
    name: "a pushed branch beats an unpushed branch committed after it",
    links: [
      link("l-2", K.WroteBranch, "feat/a", T1),
      link("l-1", K.CommittedBranch, "feat/b", T2),
    ],
    expected: "feat/a",
  },
  {
    name: "a session that pushed nothing shows its local branch on Desktop only",
    links: [link("l-1", K.CommittedBranch, "feat/local", T1)],
    expected: null,
    desktopExpected: "feat/local",
  },
  {
    name: "the default branch is never picked over another written branch",
    links: [
      link("l-2", K.WroteBranch, "feat/x", T1),
      link("l-1", K.WroteBranch, LINKED_BRANCH_FIXTURE_DEFAULT_BRANCH, T2),
    ],
    expected: "feat/x",
  },
  {
    name: "links with no observed time fall back to createdAt, then id",
    links: [
      { ...link("l-1", K.WroteBranch, "feat/new", null), createdAt: T2 },
      { ...link("l-2", K.WroteBranch, "feat/old", null), createdAt: T1 },
    ],
    expected: "feat/new",
  },
];

export function linkedBranchFixtureLinksInReadOrder(
  links: readonly LinkedBranchFixtureLink[]
): LinkedBranchFixtureLink[] {
  return [...links].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  );
}

function link(
  id: string,
  kind: LinkedBranchFixtureLinkKind,
  branchName: string,
  observedAt: string | null,
  prNumber?: number
): LinkedBranchFixtureLink {
  return {
    id,
    kind,
    branchName,
    observedAt,
    createdAt: BATCH,
    ...(prNumber === undefined ? {} : { prNumber }),
  };
}

import type {
  ArtifactLinkEndpoint,
  ArtifactLinkWithEndpoints,
} from "@repo/api/src/types/artifact";
import type { FileAttachment } from "@repo/api/src/types/attachment";
import { ThreadStatus } from "@repo/api/src/types/comment";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { type DocumentDetail, IssueStatus } from "@repo/api/src/types/document";
import { issueDesignHistory } from "@repo/app/issues/components/detail-design/issue-detail-design-fixtures";
import type { LinkedWorkBranch } from "@repo/app/issues/components/linked-work/linked-work-card";
import {
  BRANCH_CLOSED,
  BRANCH_IN_PROGRESS,
  BRANCH_IN_REVIEW,
  BRANCH_MERGED,
} from "@repo/app/issues/components/linked-work/linked-work-card.fixtures";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import {
  ARTIFACT_ANCHOR,
  artifactLinksFixture,
  documentActivityRoute,
  documentCommentThreadsRoute,
  documentDetailRoutes,
  documentSessionsRoute,
  documentThread,
  issueDetailFixture,
  issuePlanLinkFixture,
  link,
  textAnchor,
} from "./document-detail-fixtures";
import { marco, priya } from "./org-people-fixtures";
import { projectArtifactsFixture } from "./projects-fixtures";

// The live issue page (`DocumentEditorContainer` on an issue) in each state
// the Issue detail design (ISS-12576, DI-07) draws, built from the reads the
// page makes: the issue, its resolved links (sub-issues, the issue it is a
// sub-issue of, its branches), its activity and its comments.

const [, ISSUE_11403, ISSUE_11404] = projectArtifactsFixture.issues;

/** A checked task-list line in an issue body (`- [x] ...`). */
const CHECKED_TASK_LINE = /^- \[x\] .*\n/gm;
/** The body's leading `# Title` line, which the page's title field shows. */
const TITLE_LINE = /^# .*\n\n/;

/**
 * The shared fixture's issue body without its title line, and without its
 * checked task line, since one renders below 4.5:1 text contrast. ISS-13948
 * retires this fixture deviation.
 */
export const issueBody = (issueDetailFixture.latestVersionContent ?? "")
  .replace(TITLE_LINE, "")
  .replace(CHECKED_TASK_LINE, "");

/** The passage of the body the text comment is on. */
export const ISSUE_COMMENTED_PASSAGE = "every session on the branch together";

/** The issue as its page reads it. */
export const issueFixture: DocumentDetail = withBody(
  issueDetailFixture,
  issueBody
);

/** A comment on a passage of the body, quoting it in the rail. */
export const issueTextComment: CommentThreadDto = documentThread({
  anchor: textAnchor(ISSUE_COMMENTED_PASSAGE),
  author: priya,
  body: "Should lanes keep the session's own colour here?",
  documentId: issueFixture.id,
  id: "issue-thread-text",
});

/** A comment on the issue as a whole. */
export const issueWholeComment: CommentThreadDto = documentThread({
  anchor: ARTIFACT_ANCHOR,
  author: marco,
  body: "Can this ship before the zoom presets?",
  documentId: issueFixture.id,
  id: "issue-thread-issue",
});

/** Both kinds of comment, and one already resolved. */
export const issueComments: readonly CommentThreadDto[] = [
  issueTextComment,
  issueWholeComment,
  documentThread({
    anchor: ARTIFACT_ANCHOR,
    author: priya,
    body: "The lanes keep the trace's zoom.",
    documentId: issueFixture.id,
    id: "issue-thread-resolved",
    status: ThreadStatus.Resolved,
  }),
];

/** One state of the issue: everything its page shows that changes. */
export type IssueScenario = {
  status: IssueStatus;
  /** The owner; `null` before anyone picks the issue up. */
  assignee: DocumentDetail["assignee"];
  /** The issues this issue produces. */
  subIssues: readonly ArtifactLinkEndpoint[];
  /** The issue that produces this one. */
  parent: ArtifactLinkEndpoint | null;
  branches: readonly LinkedWorkBranch[];
  attachments: FileAttachment[];
  threads: readonly CommentThreadDto[];
  /** The rest of the project's links: the PRD's, and the issue's plan. */
  links: readonly ArtifactLinkWithEndpoints[];
};

/**
 * Done: its branch merged, two sub-issues, both kinds of comment and a
 * resolved one, and the history up to Done.
 */
export const DEFAULT_ISSUE_SCENARIO: IssueScenario = {
  status: IssueStatus.Done,
  assignee: issueDetailFixture.assignee,
  subIssues: [ISSUE_11403, ISSUE_11404].flatMap((issue) =>
    issue ? [issue] : []
  ),
  parent: null,
  branches: [BRANCH_MERGED],
  attachments: [],
  threads: issueComments,
  links: [...artifactLinksFixture, issuePlanLinkFixture],
};

/** The design's branch states, for the stories that pick one. */
export const ISSUE_BRANCHES = {
  closed: BRANCH_CLOSED,
  inProgress: BRANCH_IN_PROGRESS,
  inReview: BRANCH_IN_REVIEW,
} as const;

/** The issue's parent in the Sub-issue story. */
export const ISSUE_PARENT = ISSUE_11403 ?? null;

/**
 * Every read the issue page makes, answered for `overrides` (each field over
 * the Default scenario) on `document` and its older `versions`, with the org's comments on the unified API so the rail
 * and the body's marks show them.
 */
export function issueScenarioRoutes(
  overrides: Partial<IssueScenario> = {},
  document: DocumentDetail = issueFixture,
  versions: Record<number, DocumentDetail> = {}
): FixtureRoute[] {
  const scenario = { ...DEFAULT_ISSUE_SCENARIO, ...overrides };
  const issue: DocumentDetail = {
    ...document,
    assignee: scenario.assignee,
    assigneeId: scenario.assignee?.id ?? null,
    status: scenario.status,
  };
  return [
    documentCommentThreadsRoute(issue.id, scenario.threads),
    documentActivityRoute(issue.id, issueDesignHistory(scenario.status)),
    documentSessionsRoute(issue.id),
    issueLinksRoute(issue.id, [
      ...scenario.links,
      ...(scenario.parent ? [link(scenario.parent, issueEndpoint(issue))] : []),
      ...scenario.subIssues.map((sub) => link(issueEndpoint(issue), sub)),
      ...scenario.branches.map((card) =>
        link(issueEndpoint(issue), branchEndpoint(card))
      ),
    ]),
    ...documentDetailRoutes(issue, {
      attachments: scenario.attachments,
      versions,
    }),
  ];
}

/** `document` with `body` as its latest content. */
export function withBody(
  document: DocumentDetail,
  body: string
): DocumentDetail {
  return {
    ...document,
    latestVersionContent: body,
    version: { ...document.version, content: body },
  };
}

/**
 * The issue's resolved links, read in both directions as the issue canvas
 * reads them (`direction=both`); `source` and `target` read one side.
 */
function issueLinksRoute(
  issueId: string,
  links: readonly ArtifactLinkWithEndpoints[]
): FixtureRoute {
  return {
    method: "GET",
    path: "/artifact-links/resolved",
    respond: ({ searchParams }) => {
      const id = searchParams.get("artifactId") ?? "";
      const direction = searchParams.get("direction");
      return links.filter((row) => {
        if (direction === "source") {
          return row.targetId === id;
        }
        if (direction === "target") {
          return row.sourceId === id;
        }
        return id === issueId
          ? row.sourceId === id || row.targetId === id
          : row.sourceId === id;
      });
    },
  };
}

/** The issue as a link endpoint, from the project's issue of the same id. */
function issueEndpoint(issue: DocumentDetail): ArtifactLinkEndpoint {
  const listed = projectArtifactsFixture.issues.find(
    (candidate) => candidate.id === issue.id
  );
  if (!listed) {
    throw new Error(`No project artifact for ${issue.slug}`);
  }
  return { ...listed, status: issue.status };
}

/** A branch endpoint carrying what the Branch card shows of `card`. */
function branchEndpoint(card: LinkedWorkBranch): ArtifactLinkEndpoint {
  const { branch } = projectArtifactsFixture;
  return {
    ...branch,
    id: `branch-${card.key}`,
    name: card.name,
    branch: {
      branchName: card.name,
      currentPullRequest: null,
      measurements: {
        pullRequest: card.pullRequest
          ? {
              number: card.pullRequest.number,
              title: card.pullRequest.title,
              prState: card.pullRequest.state,
              htmlUrl: card.pullRequest.url,
              repositoryFullName: card.repoShortName
                ? `closedloop-ai/${card.repoShortName}`
                : null,
            }
          : null,
        checksStatus: card.checksStatus,
        checksPassed: card.checksPassed,
        checksTotal: card.checksTotal,
        additions: card.additions,
        deletions: card.deletions,
      },
    },
  };
}

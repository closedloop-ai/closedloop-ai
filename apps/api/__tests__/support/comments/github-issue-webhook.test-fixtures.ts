import type {
  IssueComment,
  IssueCommentCreatedEvent,
} from "@octokit/webhooks-types";
import {
  createInstallationLite,
  createReactions,
  createRepository,
  createSender,
} from "@/__tests__/fixtures/github-webhook-fixtures";
export function makeIssueCommentEvent(
  overrides: Partial<IssueCommentCreatedEvent> = {}
): IssueCommentCreatedEvent {
  return {
    action: "created",
    issue: makeIssue(),
    comment: makeIssueComment(),
    repository: createRepository(789),
    sender: createSender({ login: "reviewer", id: 99_999 }),
    installation: createInstallationLite(),
    ...overrides,
  };
}

export function makeIssue(
  overrides: Partial<IssueCommentCreatedEvent["issue"]> = {}
): IssueCommentCreatedEvent["issue"] {
  const number = overrides.number ?? 42;
  const apiUrl = `https://api.github.com/repos/owner/test-repo/issues/${number}`;
  const htmlUrl = `https://github.com/owner/test-repo/pull/${number}`;
  return {
    url: apiUrl,
    repository_url: "https://api.github.com/repos/owner/test-repo",
    labels_url: `${apiUrl}/labels{/name}`,
    comments_url: `${apiUrl}/comments`,
    events_url: `${apiUrl}/events`,
    html_url: htmlUrl,
    id: 42,
    node_id: "PR_42",
    number,
    title: "Test PR",
    user: createSender(),
    labels: [],
    state: "open",
    locked: false,
    assignee: null,
    assignees: [],
    milestone: null,
    comments: 1,
    created_at: "2026-02-10T00:00:00Z",
    updated_at: "2026-02-10T12:00:00Z",
    closed_at: null,
    author_association: "MEMBER",
    active_lock_reason: null,
    draft: false,
    pull_request: {
      url: `https://api.github.com/repos/owner/test-repo/pulls/${number}`,
      html_url: htmlUrl,
      diff_url: `${htmlUrl}.diff`,
      patch_url: `${htmlUrl}.patch`,
      merged_at: null,
    },
    body: null,
    reactions: createReactions(apiUrl),
    timeline_url: `${apiUrl}/timeline`,
    state_reason: null,
    ...overrides,
  };
}

export function makeIssueComment(
  overrides: Partial<IssueComment> = {}
): IssueComment {
  const id = overrides.id ?? 123_456;
  const apiUrl = `https://api.github.com/repos/owner/test-repo/issues/comments/${id}`;
  return {
    url: apiUrl,
    html_url: `https://github.com/owner/test-repo/pull/42#issuecomment-${id}`,
    issue_url: "https://api.github.com/repos/owner/test-repo/issues/42",
    id,
    node_id: `IC_${id}`,
    user: createSender({
      login: "reviewer",
      id: 99_999,
      avatar_url: "https://example.com/avatar.png",
    }),
    created_at: "2026-02-10T12:00:00Z",
    updated_at: "2026-02-10T12:00:00Z",
    author_association: "CONTRIBUTOR",
    body: "Conversation note",
    reactions: createReactions(apiUrl),
    performed_via_github_app: null,
    ...overrides,
  };
}

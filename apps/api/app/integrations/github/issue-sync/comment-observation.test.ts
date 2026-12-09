import { describe, expect, it } from "vitest";
import { observeGitHubIssueComment } from "./comment-observation";

const source = {
  body: "Remote edit\n<!-- closedloop-comment:org:comment -->",
  updated_at: "2026-12-03T12:00:00Z",
  user: { id: 123 },
};
const existing = {
  deleted: false,
  observedAt: new Date(source.updated_at),
  publication: {},
};

describe("GitHub issue comment observation", () => {
  it("applies a deletion with the previous edit timestamp and ignores replay after tombstoning", () => {
    expect(
      observeGitHubIssueComment({
        source,
        existing,
        historical: false,
        deleted: true,
      })
    ).toBe("apply");
    expect(
      observeGitHubIssueComment({
        source,
        existing: { ...existing, deleted: true },
        historical: false,
        deleted: true,
      })
    ).toBe("ignore");
  });
  it("does not discard a remote edit merely because it retains the publication marker", () => {
    expect(
      observeGitHubIssueComment({
        source,
        existing: {
          ...existing,
          observedAt: null,
          publication: { githubUserId: "123", publishedBody: "Original body" },
        },
        historical: false,
        deleted: false,
      })
    ).toBe("apply");
  });
  it("suppresses only the exact body published by the original GitHub actor", () => {
    const publication = { githubUserId: "123", publishedBody: source.body };
    expect(
      observeGitHubIssueComment({
        source,
        existing: { ...existing, observedAt: null, publication },
        historical: false,
        deleted: false,
      })
    ).toBe("echo");
    expect(
      observeGitHubIssueComment({
        source: { ...source, user: { id: 456 } },
        existing: { ...existing, observedAt: null, publication },
        historical: false,
        deleted: false,
      })
    ).toBe("apply");
  });
  it("ignores old observations and deletion of an unimported comment", () => {
    expect(
      observeGitHubIssueComment({
        source,
        existing: { ...existing, observedAt: new Date("2026-12-03T12:00:01Z") },
        historical: true,
        deleted: false,
      })
    ).toBe("ignore");
    expect(
      observeGitHubIssueComment({
        source,
        existing: null,
        historical: false,
        deleted: true,
      })
    ).toBe("ignore");
  });
});

describe("GitHub second-precision comment ordering", () => {
  it.each([true, false])(
    "applies a distinct body at the same provider timestamp (historical=%s)",
    (historical) => {
      expect(
        observeGitHubIssueComment({
          source,
          existing: {
            ...existing,
            publication: {
              body: "Earlier body",
              publishedBody: "Earlier body",
            },
          },
          historical,
          deleted: false,
        })
      ).toBe("apply");
    }
  );
  it("keeps an exact source replay quiet without requiring a ClosedLoop publication actor", () => {
    expect(
      observeGitHubIssueComment({
        source,
        existing: {
          ...existing,
          publication: {
            body: source.body,
            publishedBody: source.body,
            user: { id: 123 },
          },
        },
        historical: true,
        deleted: false,
      })
    ).toBe("ignore");
  });
  it("prefers the confirmed published body over an older raw source body", () => {
    expect(
      observeGitHubIssueComment({
        source,
        existing: {
          ...existing,
          publication: {
            body: source.body,
            publishedBody: "Later confirmed body",
          },
        },
        historical: false,
        deleted: false,
      })
    ).toBe("apply");
  });
});

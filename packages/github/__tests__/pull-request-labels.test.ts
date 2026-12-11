import {
  mapTagsToPullRequestLabels,
  PullRequestLabelLimit,
  TAG_COLOR_LABEL_HEX,
  TAG_LABEL_DESCRIPTION,
} from "@repo/api/src/types/pull-request-label";
import { PullRequestLabelSyncStatus } from "@repo/api/src/types/pull-request-label-sync-status";
import { TagColor } from "@repo/api/src/types/tag";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/observability/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import type { Octokit } from "@octokit/rest";
import { log } from "@repo/observability/log";
import {
  ensureRepositoryLabelsExist,
  reconcilePullRequestLabels,
} from "../pull-request-labels";

const OWNER = "acme";
const REPO = "widgets";
const PULL_NUMBER = 42;
const TARGET = { owner: OWNER, repo: REPO, pullNumber: PULL_NUMBER };
const REPOSITORY = { owner: OWNER, repo: REPO };
const OTHER_REPOSITORY = { owner: OWNER, repo: "gadgets" };
const LABEL_ALREADY_EXISTS_STATUS = 422;
const LABEL_NOT_FOUND_STATUS = 404;

const listLabelsOnIssue = vi.fn();
const listLabelsForRepo = vi.fn();
const getLabel = vi.fn();
const createLabel = vi.fn();
const addLabels = vi.fn();

function makeOctokit(): Octokit {
  return {
    rest: {
      issues: {
        listLabelsOnIssue,
        listLabelsForRepo,
        getLabel,
        createLabel,
        addLabels,
      },
    },
  } as unknown as Octokit;
}

function labelPage(names: string[]) {
  return { data: names.map((name) => ({ name })) };
}

const INFRA_TAG = { name: "infra", color: TagColor.Blue };
const DOCS_TAG = { name: "docs", color: TagColor.Green };

beforeEach(() => {
  vi.clearAllMocks();
  listLabelsOnIssue.mockResolvedValue(labelPage([]));
  repositoryHasLabels([]);
  createLabel.mockResolvedValue({ data: {} });
  addLabels.mockResolvedValue({ data: [] });
});

describe("ensureRepositoryLabelsExist", () => {
  it("creates only the labels the repository is missing", async () => {
    repositoryHasLabels(["INFRA", "bug"]);

    const ensured = await ensureRepositoryLabelsExist(
      makeOctokit(),
      REPOSITORY,
      labelsFor([INFRA_TAG, DOCS_TAG])
    );

    expect(ensured).toEqual({ created: ["docs"], failed: [] });
    expect(createLabel).toHaveBeenCalledTimes(1);
    expect(createLabel).toHaveBeenCalledWith({
      owner: OWNER,
      repo: REPO,
      name: "docs",
      color: TAG_COLOR_LABEL_HEX[TagColor.Green],
      description: TAG_LABEL_DESCRIPTION,
    });
  });

  it("treats a concurrent create (422 already_exists) as success, not failure", async () => {
    createLabel.mockRejectedValue(
      Object.assign(new Error("Validation Failed"), {
        status: LABEL_ALREADY_EXISTS_STATUS,
      })
    );

    const ensured = await ensureRepositoryLabelsExist(
      makeOctokit(),
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );

    expect(ensured).toEqual({ created: [], failed: [] });
  });

  it("reports a non-conflict create failure in `failed`, not `created`", async () => {
    createLabel.mockRejectedValue(
      Object.assign(new Error("Service Unavailable"), { status: 503 })
    );

    const ensured = await ensureRepositoryLabelsExist(
      makeOctokit(),
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );

    expect(ensured).toEqual({ created: [], failed: ["infra"] });
  });

  it("returns an empty result without reading the repository when no labels are requested", async () => {
    const ensured = await ensureRepositoryLabelsExist(
      makeOctokit(),
      REPOSITORY,
      []
    );

    expect(ensured).toEqual({ created: [], failed: [] });
    expect(getLabel).not.toHaveBeenCalled();
    expect(createLabel).not.toHaveBeenCalled();
  });

  // ISS-14759: a repository with 239 labels took three list pages to find one.
  it("looks each label up by name instead of listing the repository's labels", async () => {
    repositoryHasLabels(["infra"]);

    const ensured = await ensureRepositoryLabelsExist(
      makeOctokit(),
      REPOSITORY,
      labelsFor([INFRA_TAG, DOCS_TAG])
    );

    expect(listLabelsForRepo).not.toHaveBeenCalled();
    expect(getLabel.mock.calls).toEqual([
      [{ owner: OWNER, repo: REPO, name: "infra" }],
      [{ owner: OWNER, repo: REPO, name: "docs" }],
    ]);
    expect(ensured).toEqual({ created: ["docs"], failed: [] });
  });

  it("treats a create error without a numeric status as a failure and logs the error", async () => {
    const error = new Error("socket hang up");
    createLabel.mockRejectedValue(error);

    const ensured = await ensureRepositoryLabelsExist(
      makeOctokit(),
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );

    expect(ensured).toEqual({ created: [], failed: ["infra"] });
    expect(log.warn).toHaveBeenCalledWith(
      "[pull-request-labels] Failed to create repository label",
      expect.objectContaining({ label: "infra", error })
    );
  });

  it("logs a non-Error rejection from the repository label lookup as thrown", async () => {
    getLabel.mockRejectedValue("plain string failure");

    const ensured = await ensureRepositoryLabelsExist(
      makeOctokit(),
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );

    expect(ensured).toEqual({ created: [], failed: ["infra"] });
    expect(log.warn).toHaveBeenCalledWith(
      "[pull-request-labels] Failed to read repository labels",
      expect.objectContaining({
        label: "infra",
        error: "plain string failure",
      })
    );
  });

  it("reports a label whose lookup fails in `failed` and does not create it", async () => {
    getLabel.mockRejectedValue(new Error("boom"));

    const ensured = await ensureRepositoryLabelsExist(
      makeOctokit(),
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );

    expect(ensured).toEqual({ created: [], failed: ["infra"] });
    expect(createLabel).not.toHaveBeenCalled();
  });

  it("reports every label in `failed` and creates none when the repository label list fails", async () => {
    const tags = tagsNamed(10);
    listLabelsForRepo.mockRejectedValue(new Error("boom"));

    const ensured = await ensureRepositoryLabelsExist(
      makeOctokit(),
      REPOSITORY,
      labelsFor(tags)
    );

    expect(ensured).toEqual({
      created: [],
      failed: tags.map((tag) => tag.name),
    });
    expect(getLabel).not.toHaveBeenCalled();
    expect(createLabel).not.toHaveBeenCalled();
  });
});

describe("ISS-14759 known repository labels", () => {
  it("remembers a label GitHub returned, for that repository only", async () => {
    repositoryHasLabels(["infra"]);
    const octokit = makeOctokit();

    await ensureRepositoryLabelsExist(
      octokit,
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );
    await ensureRepositoryLabelsExist(
      octokit,
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );
    expect(getLabel).toHaveBeenCalledTimes(1);

    await ensureRepositoryLabelsExist(
      octokit,
      OTHER_REPOSITORY,
      labelsFor([INFRA_TAG])
    );
    expect(getLabel).toHaveBeenCalledTimes(2);
    expect(getLabel).toHaveBeenLastCalledWith({
      owner: OWNER,
      repo: OTHER_REPOSITORY.repo,
      name: "infra",
    });
  });

  it("remembers a label it created", async () => {
    const octokit = makeOctokit();

    const first = await ensureRepositoryLabelsExist(
      octokit,
      REPOSITORY,
      labelsFor([DOCS_TAG])
    );
    const second = await ensureRepositoryLabelsExist(
      octokit,
      REPOSITORY,
      labelsFor([DOCS_TAG])
    );

    expect(first).toEqual({ created: ["docs"], failed: [] });
    expect(second).toEqual({ created: [], failed: [] });
    expect(getLabel).toHaveBeenCalledTimes(1);
    expect(createLabel).toHaveBeenCalledTimes(1);
  });

  it("remembers a label a concurrent create made (422 already_exists)", async () => {
    createLabel.mockRejectedValue(
      Object.assign(new Error("Validation Failed"), {
        status: LABEL_ALREADY_EXISTS_STATUS,
      })
    );
    const octokit = makeOctokit();

    await ensureRepositoryLabelsExist(
      octokit,
      REPOSITORY,
      labelsFor([DOCS_TAG])
    );
    await ensureRepositoryLabelsExist(
      octokit,
      REPOSITORY,
      labelsFor([DOCS_TAG])
    );

    expect(getLabel).toHaveBeenCalledTimes(1);
    expect(createLabel).toHaveBeenCalledTimes(1);
  });

  it("does not remember a label whose lookup or create failed", async () => {
    getLabel.mockRejectedValueOnce(
      Object.assign(new Error("Service Unavailable"), { status: 503 })
    );
    createLabel.mockRejectedValueOnce(
      Object.assign(new Error("Service Unavailable"), { status: 503 })
    );
    const octokit = makeOctokit();

    await ensureRepositoryLabelsExist(
      octokit,
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );
    await ensureRepositoryLabelsExist(
      octokit,
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );
    const third = await ensureRepositoryLabelsExist(
      octokit,
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );

    expect(getLabel).toHaveBeenCalledTimes(3);
    expect(third).toEqual({ created: ["infra"], failed: [] });
  });

  // The entries live on the client, and `getInstallationOctokit` replaces an
  // installation's client when its token is renewed.
  it("starts empty for a new client", async () => {
    repositoryHasLabels(["infra"]);

    await ensureRepositoryLabelsExist(
      makeOctokit(),
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );
    await ensureRepositoryLabelsExist(
      makeOctokit(),
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );

    expect(getLabel).toHaveBeenCalledTimes(2);
  });

  it("forgets a repository's labels when an add to its pull request fails", async () => {
    repositoryHasLabels(["infra"]);
    const octokit = makeOctokit();
    await ensureRepositoryLabelsExist(
      octokit,
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );
    await ensureRepositoryLabelsExist(
      octokit,
      OTHER_REPOSITORY,
      labelsFor([INFRA_TAG])
    );
    addLabels.mockRejectedValueOnce(new Error("Validation Failed"));

    await reconcilePullRequestLabels(octokit, TARGET, labelsFor([INFRA_TAG]));
    getLabel.mockClear();
    await ensureRepositoryLabelsExist(
      octokit,
      REPOSITORY,
      labelsFor([INFRA_TAG])
    );
    await ensureRepositoryLabelsExist(
      octokit,
      OTHER_REPOSITORY,
      labelsFor([INFRA_TAG])
    );

    expect(getLabel.mock.calls).toEqual([
      [{ owner: OWNER, repo: REPO, name: "infra" }],
    ]);
  });
});

describe("reconcilePullRequestLabels", () => {
  it("creates missing labels and adds them to the pull request", async () => {
    const result = await reconcilePullRequestLabels(
      makeOctokit(),
      TARGET,
      labelsFor([INFRA_TAG, DOCS_TAG])
    );

    expect(result.status).toBe(PullRequestLabelSyncStatus.Applied);
    expect(result.createdLabels).toEqual(["infra", "docs"]);
    expect(result.addedLabels).toEqual(["infra", "docs"]);
    expect(addLabels).toHaveBeenCalledWith({
      owner: OWNER,
      repo: REPO,
      issue_number: PULL_NUMBER,
      labels: ["infra", "docs"],
    });
  });

  it("applies a set larger than one batch across successive writes", async () => {
    const count = PullRequestLabelLimit.ApplyBatchSize + 1;
    const tags = Array.from({ length: count }, (_unused, index) => ({
      name: `tag-${String(index).padStart(3, "0")}`,
      color: TagColor.Teal,
    }));

    const result = await reconcilePullRequestLabels(
      makeOctokit(),
      TARGET,
      labelsFor(tags)
    );

    expect(result.status).toBe(PullRequestLabelSyncStatus.Applied);
    expect(result.addedLabels).toHaveLength(count);
    expect(addLabels).toHaveBeenCalledTimes(2);
    expect(addLabels.mock.calls[0]?.[0].labels).toHaveLength(
      PullRequestLabelLimit.ApplyBatchSize
    );
    expect(addLabels.mock.calls[1]?.[0].labels).toEqual([
      `tag-${String(count - 1).padStart(3, "0")}`,
    ]);
  });

  it("reports the batches that landed when a later batch fails", async () => {
    const count = PullRequestLabelLimit.ApplyBatchSize + 1;
    const tags = Array.from({ length: count }, (_unused, index) => ({
      name: `tag-${String(index).padStart(3, "0")}`,
      color: TagColor.Teal,
    }));
    addLabels
      .mockResolvedValueOnce({ data: [] })
      .mockRejectedValueOnce(new Error("provider unavailable"));

    const result = await reconcilePullRequestLabels(
      makeOctokit(),
      TARGET,
      labelsFor(tags)
    );

    expect(result.status).toBe(PullRequestLabelSyncStatus.Failed);
    expect(result.addedLabels).toHaveLength(
      PullRequestLabelLimit.ApplyBatchSize
    );
  });

  it("is a no-op on re-delivery once every tag label is present", async () => {
    listLabelsOnIssue.mockResolvedValue(labelPage(["infra", "docs"]));

    const result = await reconcilePullRequestLabels(
      makeOctokit(),
      TARGET,
      labelsFor([INFRA_TAG, DOCS_TAG])
    );

    expect(result.status).toBe(PullRequestLabelSyncStatus.NoOp);
    expect(createLabel).not.toHaveBeenCalled();
    expect(addLabels).not.toHaveBeenCalled();
  });

  it("does not clobber manually-added labels", async () => {
    listLabelsOnIssue.mockResolvedValue(
      labelPage(["needs-triage", "do-not-merge", "INFRA"])
    );
    repositoryHasLabels(["needs-triage", "infra"]);

    const result = await reconcilePullRequestLabels(
      makeOctokit(),
      TARGET,
      labelsFor([INFRA_TAG, DOCS_TAG])
    );

    expect(result.addedLabels).toEqual(["docs"]);
    expect(addLabels).toHaveBeenCalledWith({
      owner: OWNER,
      repo: REPO,
      issue_number: PULL_NUMBER,
      labels: ["docs"],
    });
  });

  it("does nothing when the artifact carries no tags", async () => {
    const result = await reconcilePullRequestLabels(makeOctokit(), TARGET, []);

    expect(result.status).toBe(PullRequestLabelSyncStatus.NoOp);
    expect(listLabelsOnIssue).not.toHaveBeenCalled();
    expect(addLabels).not.toHaveBeenCalled();
  });

  it("fails closed (writes nothing) when the PR label read fails", async () => {
    listLabelsOnIssue.mockRejectedValue(new Error("rate limited"));

    const result = await reconcilePullRequestLabels(
      makeOctokit(),
      TARGET,
      labelsFor([INFRA_TAG])
    );

    expect(result.status).toBe(PullRequestLabelSyncStatus.Failed);
    expect(createLabel).not.toHaveBeenCalled();
    expect(addLabels).not.toHaveBeenCalled();
  });

  it("reports failure without throwing when the label write is rejected", async () => {
    listLabelsOnIssue.mockResolvedValue(labelPage(["infra"]));
    addLabels.mockRejectedValue(new Error("forbidden"));

    const result = await reconcilePullRequestLabels(
      makeOctokit(),
      TARGET,
      labelsFor([INFRA_TAG, DOCS_TAG])
    );

    expect(result.status).toBe(PullRequestLabelSyncStatus.Failed);
    expect(result.addedLabels).toEqual([]);
    expect(result.knownAppliedLabels).toEqual(["infra"]);
  });

  it("fails without creating or adding when the repository label read fails", async () => {
    listLabelsOnIssue.mockResolvedValue(labelPage(["infra"]));
    getLabel.mockRejectedValue(new Error("boom"));

    const result = await reconcilePullRequestLabels(
      makeOctokit(),
      TARGET,
      labelsFor([INFRA_TAG, DOCS_TAG])
    );

    expect(result.status).toBe(PullRequestLabelSyncStatus.Failed);
    expect(result.knownAppliedLabels).toEqual(["infra"]);
    expect(result.createdLabels).toEqual([]);
    expect(result.addedLabels).toEqual([]);
    expect(createLabel).not.toHaveBeenCalled();
    expect(addLabels).not.toHaveBeenCalled();
  });

  it("excludes a label whose create failed transiently from the add batch", async () => {
    createLabel.mockImplementation((args: { name: string }) => {
      if (args.name === "docs") {
        return Promise.reject(
          Object.assign(new Error("Service Unavailable"), { status: 503 })
        );
      }
      return Promise.resolve({ data: {} });
    });

    const result = await reconcilePullRequestLabels(
      makeOctokit(),
      TARGET,
      labelsFor([INFRA_TAG, DOCS_TAG])
    );

    expect(addLabels).toHaveBeenCalledWith({
      owner: OWNER,
      repo: REPO,
      issue_number: PULL_NUMBER,
      labels: ["infra"],
    });
    expect(result.addedLabels).toEqual(["infra"]);
    expect(result.status).toBe(PullRequestLabelSyncStatus.Failed);
  });

  it("fails without writing when every missing label's create failed", async () => {
    createLabel.mockRejectedValue(
      Object.assign(new Error("Service Unavailable"), { status: 503 })
    );

    const result = await reconcilePullRequestLabels(
      makeOctokit(),
      TARGET,
      labelsFor([INFRA_TAG])
    );

    expect(addLabels).not.toHaveBeenCalled();
    expect(result.status).toBe(PullRequestLabelSyncStatus.Failed);
    expect(result.addedLabels).toEqual([]);
  });

  // PR #10370 review: one lookup per label made a 10-tag desktop PR create
  // wait on 10 sequential requests, and a pull request takes up to 100 labels.
  it("checks more labels than the list's page bound against one paged list", async () => {
    const tags = tagsNamed(10);
    const others = Array.from({ length: 150 }, (_u, i) => `other-${i}`);
    const present = tags
      .map((tag) => tag.name)
      .filter((name) => name < "tag-008");
    repositoryHasLabels([...others, ...present]);

    const result = await reconcilePullRequestLabels(
      makeOctokit(),
      TARGET,
      labelsFor(tags)
    );

    expect(getLabel).not.toHaveBeenCalled();
    expect(listLabelsForRepo.mock.calls.map(([args]) => args.page)).toEqual([
      1, 2,
    ]);
    expect(result.createdLabels).toEqual(["tag-008", "tag-009"]);
    expect(addLabels).toHaveBeenCalledTimes(1);
    expect(result.addedLabels).toEqual(tags.map((tag) => tag.name));
    expect(result.status).toBe(PullRequestLabelSyncStatus.Applied);
  });

  it("pages the pull request label read past the first page", async () => {
    const firstPage = Array.from({ length: 100 }, (_u, i) => `existing-${i}`);
    listLabelsOnIssue
      .mockResolvedValueOnce(labelPage(firstPage))
      .mockResolvedValueOnce(labelPage(["infra"]));

    const result = await reconcilePullRequestLabels(
      makeOctokit(),
      TARGET,
      labelsFor([INFRA_TAG])
    );

    expect(listLabelsOnIssue).toHaveBeenCalledTimes(2);
    expect(result.status).toBe(PullRequestLabelSyncStatus.NoOp);
  });
});

function labelsFor(tags: Parameters<typeof mapTagsToPullRequestLabels>[0]) {
  return mapTagsToPullRequestLabels(tags).labels;
}

/**
 * `getLabel` finds these names, case-insensitively, and 404s the rest;
 * `listLabelsForRepo` pages through them.
 */
function repositoryHasLabels(names: readonly string[]) {
  listLabelsForRepo.mockImplementation(
    (args: { page: number; per_page: number }) =>
      Promise.resolve(
        labelPage(
          names.slice(
            (args.page - 1) * args.per_page,
            args.page * args.per_page
          )
        )
      )
  );
  const present = new Set(names.map((name) => name.toLowerCase()));
  getLabel.mockImplementation((args: { name: string }) =>
    present.has(args.name.toLowerCase())
      ? Promise.resolve({ data: { name: args.name } })
      : Promise.reject(
          Object.assign(new Error("Not Found"), {
            status: LABEL_NOT_FOUND_STATUS,
          })
        )
  );
}

function tagsNamed(count: number) {
  return Array.from({ length: count }, (_unused, index) => ({
    name: `tag-${String(index).padStart(3, "0")}`,
    color: TagColor.Teal,
  }));
}

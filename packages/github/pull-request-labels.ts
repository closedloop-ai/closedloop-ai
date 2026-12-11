import "server-only";
import type { Octokit } from "@octokit/rest";
import {
  batchPullRequestLabels,
  normalizePullRequestLabelName,
  type PullRequestLabelSpec,
  pullRequestLabelsToAdd,
} from "@repo/api/src/types/pull-request-label";
import {
  emptyPullRequestLabelSyncResult,
  type PullRequestLabelSyncResult,
  PullRequestLabelSyncStatus,
} from "@repo/api/src/types/pull-request-label-sync-status";
import { log } from "@repo/observability/log";
import { z } from "zod";

const LABEL_PAGE_SIZE = 100;
const MAX_LABEL_PAGES = 5;

const LABEL_ALREADY_EXISTS_STATUS = 422;

/**
 * Outcome of ensuring the repository's labels exist. `created` is the subset
 * this pass actually created; `failed` is the subset a failed lookup or a
 * non-conflict create error left unconfirmed. A label in `failed` must NOT be
 * sent to `addLabels`: the add endpoint 422s the ENTIRE batch on a single
 * unknown label, so one transient failure would otherwise drop every valid
 * label too.
 */
export type EnsureRepositoryLabelsResult = {
  created: string[];
  failed: string[];
};

export type PullRequestLabelTarget = {
  owner: string;
  repo: string;
  pullNumber: number;
};

export async function listPullRequestLabelNames(
  octokit: Octokit,
  target: PullRequestLabelTarget
): Promise<string[] | null> {
  const names: string[] = [];
  try {
    for (let page = 1; page <= MAX_LABEL_PAGES; page++) {
      const { data } = await octokit.rest.issues.listLabelsOnIssue({
        owner: target.owner,
        repo: target.repo,
        issue_number: target.pullNumber,
        per_page: LABEL_PAGE_SIZE,
        page,
      });
      names.push(...data.map((label) => label.name));
      if (data.length < LABEL_PAGE_SIZE) {
        break;
      }
    }
    return names;
  } catch (error) {
    log.warn("[pull-request-labels] Failed to read pull request labels", {
      owner: target.owner,
      repo: target.repo,
      pullNumber: target.pullNumber,
      error: errorMessage(error),
    });
    return null;
  }
}

/**
 * Create every label the repository is missing. Idempotent: labels that already
 * exist are skipped, and a concurrent create that loses the race (422
 * `already_exists`) is treated as success rather than a failure.
 *
 * ISS-14759: a few labels are each looked up by name rather than by listing
 * every label in the repository (three pages for a repository with 239
 * labels), and a name GitHub confirmed is remembered for the client (see
 * {@link knownRepositoryLabels}), so a warm client makes no lookup. More
 * labels than the list read's page bound are checked against the list
 * instead, so the reads never exceed that bound.
 *
 * `failed` names a label whose lookup or NON-conflict create failed, so it may
 * be missing. The caller must exclude those from the add batch (an apply
 * against a missing label 422s the whole request), so one transient failure
 * cannot reject every valid label.
 */
export async function ensureRepositoryLabelsExist(
  octokit: Octokit,
  repository: { owner: string; repo: string },
  labels: readonly PullRequestLabelSpec[]
): Promise<EnsureRepositoryLabelsResult> {
  if (labels.length === 0) {
    return { created: [], failed: [] };
  }

  const known = knownLabelNames(octokit, repository);
  const unknown = labels.filter(
    (label) => !known.has(normalizePullRequestLabelName(label.name))
  );
  // A lookup is one request per label; the list is at most MAX_LABEL_PAGES
  // requests however many labels it answers for.
  // Cap source: https://github.com/closedloop-ai/closedloop-ai/pull/10370#discussion_r4796110610
  if (unknown.length > MAX_LABEL_PAGES) {
    const listed = await listRepositoryLabelNames(octokit, repository);
    if (listed === null) {
      return { created: [], failed: unknown.map((label) => label.name) };
    }
    const existing = new Set(listed.map(normalizePullRequestLabelName));
    return await ensureEachLabel(unknown, known, (label) =>
      existing.has(normalizePullRequestLabelName(label.name))
        ? Promise.resolve(LabelCreateOutcome.Exists)
        : createLabelTolerantOfConflict(octokit, repository, label)
    );
  }
  return await ensureEachLabel(unknown, known, (label) =>
    ensureRepositoryLabel(octokit, repository, label)
  );
}

export async function reconcilePullRequestLabels(
  octokit: Octokit,
  target: PullRequestLabelTarget,
  desiredLabels: readonly PullRequestLabelSpec[]
): Promise<PullRequestLabelSyncResult> {
  if (desiredLabels.length === 0) {
    return emptyPullRequestLabelSyncResult(PullRequestLabelSyncStatus.NoOp);
  }

  const currentNames = await listPullRequestLabelNames(octokit, target);
  if (currentNames === null) {
    return emptyPullRequestLabelSyncResult(PullRequestLabelSyncStatus.Failed);
  }

  const knownAlreadyApplied = knownRequestedLabelNames(
    currentNames,
    desiredLabels
  );
  const additions = pullRequestLabelsToAdd(currentNames, desiredLabels);
  if (additions.length === 0) {
    return {
      ...emptyPullRequestLabelSyncResult(PullRequestLabelSyncStatus.NoOp),
      knownAppliedLabels: desiredLabels.map((label) => label.name),
    };
  }

  const ensured = await ensureRepositoryLabelsExist(
    octokit,
    { owner: target.owner, repo: target.repo },
    additions
  );

  // A label whose lookup or non-conflict create failed may be missing from the
  // repo. Sending it to the additive endpoint would 422 the ENTIRE batch and
  // drop every valid label, so exclude those names and add only the rest.
  const failedNames = new Set(
    ensured.failed.map(normalizePullRequestLabelName)
  );
  const applicable = additions.filter(
    (label) => !failedNames.has(normalizePullRequestLabelName(label.name))
  );
  if (applicable.length === 0) {
    return {
      status: PullRequestLabelSyncStatus.Failed,
      knownAppliedLabels: knownAlreadyApplied,
      createdLabels: ensured.created,
      addedLabels: [],
      droppedLabels: [],
    };
  }

  const added: string[] = [];
  for (const batch of batchPullRequestLabels(applicable)) {
    try {
      await octokit.rest.issues.addLabels({
        owner: target.owner,
        repo: target.repo,
        issue_number: target.pullNumber,
        labels: batch.map((label) => label.name),
      });
      added.push(...batch.map((label) => label.name));
    } catch (error) {
      log.warn("[pull-request-labels] Failed to add labels to pull request", {
        owner: target.owner,
        repo: target.repo,
        pullNumber: target.pullNumber,
        batchSize: batch.length,
        error,
      });
      // A remembered label may have been deleted on GitHub since; look the
      // repository's labels up again next time.
      knownRepositoryLabels.get(octokit)?.delete(repositoryKey(target));

      return {
        status: PullRequestLabelSyncStatus.Failed,
        knownAppliedLabels: [...knownAlreadyApplied, ...added],
        createdLabels: ensured.created,
        addedLabels: added,
        droppedLabels: [],
      };
    }
  }

  const status =
    ensured.failed.length > 0
      ? PullRequestLabelSyncStatus.Failed
      : PullRequestLabelSyncStatus.Applied;
  return {
    status,
    knownAppliedLabels: [...knownAlreadyApplied, ...added],
    createdLabels: ensured.created,
    addedLabels: added,
    droppedLabels: [],
  };
}

function knownRequestedLabelNames(
  currentNames: readonly string[],
  desiredLabels: readonly PullRequestLabelSpec[]
): string[] {
  const current = new Set(currentNames.map(normalizePullRequestLabelName));
  return desiredLabels
    .filter((label) => current.has(normalizePullRequestLabelName(label.name)))
    .map((label) => label.name);
}

/**
 * Three-way outcome of ensuring a single label, so the caller can tell a
 * genuine failure apart from a label that is already there:
 *  - `Created`   — this call created the label.
 *  - `Exists`    — GitHub already has it (`getLabel` returned it, or a create
 *                  answered 422 `already_exists` because a concurrent create
 *                  won the race); the label IS present, so it is safe to apply.
 *  - `Failed`    — a failed lookup or a non-conflict create error left it
 *                  unconfirmed; it must be excluded from the add batch (see
 *                  `reconcilePullRequestLabels`).
 */
const LabelCreateOutcome = {
  Created: "created",
  Exists: "exists",
  Failed: "failed",
} as const;
type LabelCreateOutcome =
  (typeof LabelCreateOutcome)[keyof typeof LabelCreateOutcome];

async function createLabelTolerantOfConflict(
  octokit: Octokit,
  repository: { owner: string; repo: string },
  label: PullRequestLabelSpec
): Promise<LabelCreateOutcome> {
  try {
    await octokit.rest.issues.createLabel({
      owner: repository.owner,
      repo: repository.repo,
      name: label.name,
      color: label.color,
      description: label.description,
    });
    return LabelCreateOutcome.Created;
  } catch (error) {
    if (statusOf(error) === LABEL_ALREADY_EXISTS_STATUS) {
      return LabelCreateOutcome.Exists;
    }
    log.warn("[pull-request-labels] Failed to create repository label", {
      owner: repository.owner,
      repo: repository.repo,
      label: normalizePullRequestLabelName(label.name),
      error,
    });
    return LabelCreateOutcome.Failed;
  }
}

function statusOf(error: unknown): number | null {
  const parsed = providerErrorStatusSchema.safeParse(error);
  return parsed.success ? parsed.data.status : null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

const providerErrorStatusSchema = z.object({ status: z.number() });

/**
 * One label's outcome: `Exists` when GitHub already has it, otherwise the
 * create's outcome. A failed lookup is `Failed`, so the label stays out of the
 * add batch.
 */
async function ensureRepositoryLabel(
  octokit: Octokit,
  repository: { owner: string; repo: string },
  label: PullRequestLabelSpec
): Promise<LabelCreateOutcome> {
  try {
    await octokit.rest.issues.getLabel({
      owner: repository.owner,
      repo: repository.repo,
      name: label.name,
    });
    return LabelCreateOutcome.Exists;
  } catch (error) {
    if (statusOf(error) === LABEL_NOT_FOUND_STATUS) {
      return await createLabelTolerantOfConflict(octokit, repository, label);
    }
    log.warn("[pull-request-labels] Failed to read repository labels", {
      owner: repository.owner,
      repo: repository.repo,
      label: normalizePullRequestLabelName(label.name),
      error,
    });
    return LabelCreateOutcome.Failed;
  }
}

function knownLabelNames(
  octokit: Octokit,
  repository: { owner: string; repo: string }
): Set<string> {
  let byRepository = knownRepositoryLabels.get(octokit);
  if (!byRepository) {
    byRepository = new Map();
    knownRepositoryLabels.set(octokit, byRepository);
  }
  const key = repositoryKey(repository);
  let names = byRepository.get(key);
  if (!names) {
    names = new Set();
    byRepository.set(key, names);
  }
  return names;
}

function repositoryKey(repository: { owner: string; repo: string }): string {
  return `${repository.owner}/${repository.repo}`;
}

const LABEL_NOT_FOUND_STATUS = 404;

/**
 * ISS-14759: normalized label names GitHub confirmed exist (it returned or
 * listed the label, created it, or answered `already_exists`), per client and
 * repository.
 *
 * Keyed by the Octokit client, so an entry is dropped with its client and needs
 * no TTL or size cap of its own. `getInstallationOctokit` replaces an
 * installation's client when its token is renewed and keeps a bounded number
 * of them (`installation-auth.ts`); a user-token client is built per call. A
 * repository's entry is also dropped when an add to one of its pull requests
 * fails.
 */
const knownRepositoryLabels = new WeakMap<Octokit, Map<string, Set<string>>>();

/**
 * Ensure each label in turn, remembering a confirmed one in `known`. `failed`
 * collects the labels `ensure` could not confirm.
 */
async function ensureEachLabel(
  labels: readonly PullRequestLabelSpec[],
  known: Set<string>,
  ensure: (label: PullRequestLabelSpec) => Promise<LabelCreateOutcome>
): Promise<EnsureRepositoryLabelsResult> {
  const created: string[] = [];
  const failed: string[] = [];
  for (const label of labels) {
    const outcome = await ensure(label);
    if (outcome === LabelCreateOutcome.Failed) {
      failed.push(label.name);
      continue;
    }
    known.add(normalizePullRequestLabelName(label.name));
    if (outcome === LabelCreateOutcome.Created) {
      created.push(label.name);
    }
  }
  return { created, failed };
}

/**
 * The repository's label names (bounded pagination), or `null` when GitHub
 * could not be read. A label past the bound reads as missing; its create then
 * answers 422 `already_exists`, which counts as present.
 */
async function listRepositoryLabelNames(
  octokit: Octokit,
  repository: { owner: string; repo: string }
): Promise<string[] | null> {
  const names: string[] = [];
  try {
    for (let page = 1; page <= MAX_LABEL_PAGES; page++) {
      const { data } = await octokit.rest.issues.listLabelsForRepo({
        owner: repository.owner,
        repo: repository.repo,
        per_page: LABEL_PAGE_SIZE,
        page,
      });
      names.push(...data.map((label) => label.name));
      if (data.length < LABEL_PAGE_SIZE) {
        break;
      }
    }
    return names;
  } catch (error) {
    log.warn("[pull-request-labels] Failed to read repository labels", {
      owner: repository.owner,
      repo: repository.repo,
      error,
    });
    return null;
  }
}

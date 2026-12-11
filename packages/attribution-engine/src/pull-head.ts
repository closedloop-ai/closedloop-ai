import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import { shellBody, shellFailed } from "./git-command.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import type { ResultRecord } from "./model.ts";
import {
  compressedCreatedPull,
  createdPull,
  type PullEvidence,
  pullUrl,
} from "./pull-identity.ts";
import { resultJson } from "./result-json.ts";
import { namedBranchValue } from "./segment-prompts.ts";
import type { ShellSegment } from "./shell-segments.ts";
import { integer, items, object, str } from "./transcript-fields.ts";

export type PullHead = { pull: Artifact; branch: string; repo?: string };

export function observedPullHeads(
  evidence: PullEvidence,
  result: ResultRecord
): PullHead[] | undefined {
  if (result.failed || shellFailed(result)) {
    return;
  }
  const outputs = [result.text, result.savedText, str(result.data.stdout)]
    .filter((text) => text !== undefined)
    .map((text) => shellBody(text).trim());
  const { create, pulls, graphqlHeads } = evidence;
  const head = create?.head;
  if (head) {
    const candidates = outputs.flatMap((text) => {
      const pull =
        createdPull(text) ??
        (create.compressed
          ? compressedCreatedPull(text, create.repo)
          : undefined);
      return pull && (!create?.repo || create.repo === pull.repo)
        ? [{ pull, branch: head }]
        : [];
    });
    return candidates.length ? candidates : undefined;
  }
  const [view] = pulls;
  if (
    !(
      graphqlHeads ||
      (pulls.length === 1 && view?.verb === "view" && !view.conflicting)
    )
  ) {
    return;
  }
  const rows = outputs.flatMap((text) =>
    readHeadRows(text, Boolean(graphqlHeads))
  );
  const heads = rows.flatMap(
    (row) => headObservation(row, graphqlHeads ? undefined : view?.target) ?? []
  );
  return heads.length ? heads : undefined;
}

export function pullHeadIndex(
  observations: Iterable<PullHead>
): Map<string, Artifact | null> {
  const heads = new Map<string, Artifact | null>();
  for (const { pull, branch, repo } of observations) {
    const key = artifactKey(pull);
    const previous = heads.get(key);
    if (
      previous === null ||
      (previous && incompatibleHead(previous, branch, repo))
    ) {
      heads.set(key, null);
    } else {
      const knownRepo = repo ?? previous?.repo;
      heads.set(key, {
        kind: ArtifactKind.Branch,
        id: branch,
        ...(knownRepo && { repo: knownRepo }),
      });
    }
  }
  return heads;
}

export function explicitHead(words: readonly string[]): string | undefined {
  const heads = new Set<string>();
  for (const [index, word] of words.entries()) {
    const option = headFlag.exec(word);
    if (option) {
      const head = namedBranchValue(option[1] ?? words[index + 1]);
      if (!head) {
        return;
      }
      heads.add(head);
    }
  }
  return heads.size === 1 ? heads.values().next().value : undefined;
}

export function graphqlHeadQuery({ words }: ShellSegment): boolean {
  return (
    words.slice(0, 3).join(" ") === "gh api graphql" &&
    words.some(
      (word) => word.includes("headRefName") && graphqlQuery.test(word)
    )
  );
}

function readHeadRows(
  text: string,
  graphql: boolean
): Record<string, unknown>[] {
  const parsed = resultJson(text);
  if (!(Object.keys(parsed.row).length || parsed.repeatedKeys || graphql)) {
    return text.split(outputLines).flatMap((line) => {
      if (!(line.trimStart().startsWith("{") && line.trimEnd().endsWith("}"))) {
        return [];
      }
      const { row, repeatedKeys } = resultJson(line);
      if (
        receiptFeatures.truncatedHead &&
        !(repeatedKeys || Object.keys(row).length)
      ) {
        return truncatedRow(line);
      }
      return repeatedKeys || row.error || row.errors || row.isError
        ? []
        : [row];
    });
  }
  const { row, repeatedKeys } = parsed;
  if (repeatedKeys || row.error || row.errors || row.isError) {
    return [];
  }
  if (!graphql || row.headRefName !== undefined) {
    return [row];
  }
  const repository = object(object(row.data).repository);
  return [
    object(repository.pullRequest),
    ...items(object(repository.pullRequests).nodes).map(object),
  ];
}

function headObservation(
  row: Record<string, unknown>,
  requested?: Artifact
): PullHead | undefined {
  const number = integer(row.number);
  const url = str(row.url ?? row.html_url);
  const received = url ? pullUrl(url) : undefined;
  if (
    (url && !received) ||
    (number !== undefined && received && String(number) !== received.id) ||
    (requested &&
      (received || number !== undefined) &&
      requested.id !== (received?.id ?? String(number))) ||
    (received && requested?.repo && received.repo !== requested.repo)
  ) {
    return;
  }
  const pull =
    received ??
    (requested?.repo
      ? { ...requested, kind: ArtifactKind.PullRequest }
      : undefined);
  const branch = namedBranchValue(str(row.headRefName ?? object(row.head).ref));
  if (pull?.repo && branch) {
    const repo = headRepository(row, pull.repo);
    if (row.isCrossRepository === true && !repo) {
      return;
    }
    return { pull, branch, repo };
  }
}

function incompatibleHead(
  prior: Artifact,
  branch: string,
  repo?: string
): boolean {
  return (
    prior.id !== branch || Boolean(prior.repo && repo && prior.repo !== repo)
  );
}

function headRepository(
  row: Record<string, unknown>,
  base: string
): string | undefined {
  const repository = object(row.headRepository);
  const owner = str(
    object(row.headRepositoryOwner).login ?? object(repository.owner).login
  );
  const name = str(repository.name);
  const qualified =
    str(repository.nameWithOwner ?? object(object(row.head).repo).full_name) ??
    (owner && name ? `${owner}/${name}` : undefined);
  if (qualified && repositoryName.test(qualified)) {
    return qualified.toLowerCase();
  }
  return row.isCrossRepository === false ? base : undefined;
}

function truncatedRow(line: string): Record<string, unknown>[] {
  const pieces = line.split(harnessTruncation);
  if (pieces.length < 2) {
    return [];
  }
  const heads = new Set(
    pieces.flatMap((piece) =>
      [...piece.matchAll(visibleHead)].map((match) => match[1])
    )
  );
  const numbers = new Set(
    pieces.flatMap((piece) =>
      [...piece.matchAll(visibleNumber)].map((match) => Number(match[1]))
    )
  );
  const [headRefName, ...otherHeads] = heads;
  const [number, ...otherNumbers] = numbers;
  return headRefName &&
    number !== undefined &&
    !otherHeads.length &&
    !otherNumbers.length
    ? [{ headRefName, number }]
    : [];
}

const repositoryName = /^[\w.-]+\/[\w.-]+$/;
const harnessTruncation = /\u2026\d+ tokens truncated\u2026/;
const visibleHead = /"headRefName":"([^"\\]+)"/g;
const visibleNumber = /"number":(\d+)(?=[,}])/g;
const headFlag = /^(?:-H|--head)(?:=(.+))?$/;
const graphqlQuery = /\bquery\b[^{}]*\{/;

const outputLines = /\r?\n/;

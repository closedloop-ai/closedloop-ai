import { type Artifact, ArtifactKind } from "./evidence-terms.ts";
import type { ResultRecord } from "./model.ts";
import { resultJson } from "./result-json.ts";
import { integer, object, str } from "./transcript-fields.ts";

export function isTypedReview(tool: string): boolean {
  return connectorReview.test(tool) || githubReview.test(tool);
}

export function typedReviewTarget(
  tool: string,
  input: Record<string, unknown>
): Artifact | undefined {
  if (connectorReview.test(tool)) {
    return typedPull(input.pr_number, str(input.repo_full_name));
  }
  const owner = str(input.owner);
  const name = str(input.repo);
  if (owner && name) {
    return typedPull(input.pullNumber, `${owner}/${name}`);
  }
}

export function reviewReceipt(
  result: ResultRecord,
  expected: Artifact
): { conflict: boolean; effect?: Artifact } {
  const visible = resultJson(result.text.replace(outputLabel, ""));
  const saved = resultJson(result.savedText?.replace(outputLabel, "") ?? "");
  if (visible.repeatedKeys || saved.repeatedKeys) {
    return { conflict: true };
  }
  let effect: Artifact | undefined;
  for (const row of reviewRows([visible.row, saved.row, result.data])) {
    if (row.pull_request_url === undefined) {
      continue;
    }
    const url = str(row.pull_request_url);
    const match = url ? responseUrl.exec(url)?.groups : undefined;
    const repo = match?.repo?.toLowerCase();
    if (
      !repo ||
      match?.number !== expected.id ||
      (expected.repo && expected.repo !== repo) ||
      (effect && effect.repo !== repo)
    ) {
      return { conflict: true };
    }
    const state = str(row.state);
    if (state && terminalReview.has(state) && integer(row.id)) {
      effect = { ...expected, repo };
    }
  }
  return { conflict: false, effect };
}

export function typedPull(
  number: unknown,
  repo: string | undefined
): Artifact | undefined {
  const id = integer(number);
  if (id && repo && repository.test(repo)) {
    return {
      id: String(id),
      kind: ArtifactKind.PullRequest,
      repo: repo.toLowerCase(),
    };
  }
}

function reviewRows(roots: readonly Record<string, unknown>[]) {
  return roots.flatMap((row) => [row, object(row.structuredContent)]);
}

const connectorReview = /(?:^|__)(?:github_)?add_review_to_pr$/;
const githubReview = /(?:^|__)pull_request_review_write$/;
const repository = /^[\w.-]+\/[\w.-]+$/;
const responseUrl =
  /^https:\/\/api\.github\.com\/repos\/(?<repo>[\w.-]+\/[\w.-]+)\/pulls\/(?<number>[1-9]\d*)$/i;
const outputLabel = /^\s*Output:\s*\r?\n/;
export const terminalReview = new Set([
  "APPROVED",
  "CHANGES_REQUESTED",
  "COMMENTED",
]);

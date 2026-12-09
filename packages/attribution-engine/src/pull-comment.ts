import { type Artifact, ArtifactKind } from "./evidence-terms.ts";
import { resultJson } from "./result-json.ts";
import { unique } from "./segment-events.ts";
import { integer, str } from "./transcript-fields.ts";

export function inlineCommentTarget(
  args: readonly string[]
): string | undefined {
  const verbs = args.flatMap((arg, index) => {
    const method = methodFlag.exec(arg);
    return method ? [method[1] ?? args[index + 1]] : [];
  });
  if (verbs.length !== 1 || verbs[0] !== "POST") {
    return;
  }
  return unique(
    args.flatMap((arg) => {
      const match = inlineEndpoint.exec(arg);
      return match?.[1] && match[2]
        ? [`${match[1].toLowerCase()}#${match[2]}`]
        : [];
    })
  );
}

export function inlineCommentReceipt(body: string, target: string): boolean {
  const { row, repeatedKeys } = resultJson(body);
  const id = integer(row.id);
  const match = inlineUrl.exec(str(row.html_url) ?? "");
  return Boolean(
    !(repeatedKeys || row.error || row.errors) &&
      id &&
      match?.[1] &&
      match[3] === String(id) &&
      `${match[1].toLowerCase()}#${match[2]}` === target
  );
}

export function issueCommentEdit(
  args: readonly string[]
): { repo: string; id: string } | undefined {
  const methods = args.flatMap((arg, index) => {
    const flag = methodFlag.exec(arg);
    return flag ? [flag[1] ?? args[index + 1]] : [];
  });
  if (methods.length !== 1 || methods[0] !== "PATCH") {
    return;
  }
  const endpoint = unique(
    args.filter((word) => issueCommentEndpoint.test(word))
  );
  const match = issueCommentEndpoint.exec(endpoint ?? "");
  if (match?.[1] && match[2]) {
    return { repo: match[1].toLowerCase(), id: match[2] };
  }
}

export function issueCommentEditReceipt(
  body: string,
  expected: { repo: string; id: string }
): Artifact | undefined {
  const { row, repeatedKeys } = resultJson(body);
  const url = issueCommentUrl.exec(str(row.html_url) ?? "");
  const updated = str(row.updated_at);
  if (
    !(repeatedKeys || row.error || row.errors || row.isError) &&
    String(integer(row.id)) === expected.id &&
    updated &&
    utcTimestamp.test(updated) &&
    url?.[1]?.toLowerCase() === expected.repo &&
    url[2] &&
    url[3] === expected.id
  ) {
    return { kind: ArtifactKind.PullRequest, repo: expected.repo, id: url[2] };
  }
}

const issueCommentEndpoint =
  /^\/?repos\/([\w.-]+\/[\w.-]+)\/issues\/comments\/([1-9]\d*)$/;
const issueCommentUrl =
  /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)#issuecomment-([1-9]\d*)$/i;
const utcTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const methodFlag = /^(?:-X|--method)(?:=(.+))?$/;
const inlineEndpoint =
  /^\/?repos\/([\w.-]+\/[\w.-]+)\/pulls\/([1-9]\d*)\/comments(?:\/[1-9]\d*\/replies)?$/;
const inlineUrl =
  /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)#discussion_r([1-9]\d*)$/i;

export const inlineCommentDetail = "inline_comment";

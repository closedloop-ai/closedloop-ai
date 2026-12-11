import { type Artifact, ArtifactKind } from "./evidence-terms.ts";
import { shellBody, shellFailed } from "./git-command.ts";
import type { CallRecord, ResultRecord } from "./model.ts";
import { resultJson } from "./result-json.ts";
import { unique } from "./segment-events.ts";
import { namedBranchValue } from "./segment-prompts.ts";
import { shellSegments } from "./shell-segments.ts";
import { integer, str } from "./transcript-fields.ts";

export type RunIdentity = { id: string; repo?: string };
export type RunProof = { run: RunIdentity; target: Artifact };

export function ciIntent(
  call: CallRecord,
  command: string
): {
  watch?: RunIdentity;
  checksPull?: true;
} {
  if (!(shellTools.test(call.name) && command.includes("gh "))) {
    return {};
  }
  const segments = shellSegments(command);
  const commands = segments.filter(({ words }) => words[0] === "gh");
  const [callPart] = commands;
  if (!callPart || commands.length !== 1) {
    return {};
  }
  const [, family, action, ...args] = callPart.words;
  if (family === "pr" && action === "checks") {
    return { checksPull: true };
  }
  if (
    family === "run" &&
    (action === "watch" || action === "view") &&
    identifier.test(args[0] ?? "")
  ) {
    const id = args[0];
    const repo = unique(
      args.flatMap((arg, i) =>
        arg === "-R" || arg === "--repo" ? [args[i + 1]?.toLowerCase()] : []
      )
    );
    if (id && (!repo || repository.test(repo))) {
      return { watch: { id, repo } };
    }
  }
  return {};
}

export function ciProof(
  intent: ReturnType<typeof ciIntent>,
  result: ResultRecord,
  pull?: Artifact
): RunProof[] {
  if (result.failed || shellFailed(result)) {
    return [];
  }
  const body = shellBody(result.text);
  if (
    intent.checksPull &&
    pull?.kind === ArtifactKind.PullRequest &&
    pull.repo
  ) {
    return [
      ...new Set(
        [...body.matchAll(runUrl)].flatMap((match) =>
          match[1]?.toLowerCase() === pull.repo && match[2] ? [match[2]] : []
        )
      ),
    ].map((id) => ({ run: { id, repo: pull.repo }, target: pull }));
  }
  const watched = intent.watch;
  if (!watched) {
    return [];
  }
  const { row, repeatedKeys } = resultJson(body);
  const returned = integer(row.databaseId ?? row.id);
  const branch = namedBranchValue(str(row.headBranch));
  const url = str(row.url);
  const match = url ? singleRunUrl.exec(url) : undefined;
  const repo = match?.[1]?.toLowerCase() ?? watched.repo;
  if (
    !(repeatedKeys || row.error) &&
    branch &&
    repo &&
    (returned === undefined || String(returned) === watched.id) &&
    (!url || match?.[2] === watched.id) &&
    (!watched.repo || repo === watched.repo) &&
    (returned !== undefined || match)
  ) {
    return [
      {
        run: { id: watched.id, repo },
        target: { kind: ArtifactKind.Branch, id: branch, repo },
      },
    ];
  }
  return [];
}

const shellTools = /^(?:bash|exec_command|shell_command|local_shell_call)$/i;
const identifier = /^[1-9]\d*$/;
const repository = /^[\w.-]+\/[\w.-]+$/;
const runUrl =
  /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/([1-9]\d*)\b/gi;
const singleRunUrl =
  /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/([1-9]\d*)(?:\/|$)/i;

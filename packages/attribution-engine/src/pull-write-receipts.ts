import { EffectVerdict } from "./effects.ts";
import { type Artifact, ArtifactKind } from "./evidence-terms.ts";
import { shellBody, shellFailed } from "./git-command.ts";
import type { Node } from "./graph-model.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import type { CallRecord, ResultRecord } from "./model.ts";
import {
  type PostedWrite,
  postedWriteIntent,
  postedWriteReceipt,
} from "./posted-pull-writes.ts";
import { inlineCommentReceipt, inlineCommentTarget } from "./pull-comment.ts";
import { observedPullHeads } from "./pull-head.ts";
import type { PullEvidence } from "./pull-identity.ts";
import { resultJson } from "./result-json.ts";
import { reviewReceipt } from "./review-evidence.ts";
import { segmentArtifact, unique } from "./segment-events.ts";
import { shellSegments } from "./shell-segments.ts";
import { integer, object, str } from "./transcript-fields.ts";

export const PullWriteKind = {
  Inline: "inline",
  Reply: "reply",
  Review: "review",
  Posted: "posted",
} as const;

export type PullWrite = {
  artifact: Artifact;
  kind: (typeof PullWriteKind)[keyof typeof PullWriteKind];
  posted?: PostedWrite;
};

export function pullWriteIntent(
  call: CallRecord,
  command: string
): PullWrite | undefined {
  const known = namedPullWrite(call, command);
  if (known || !receiptFeatures.prWriteReceipts || !shellTool.test(call.name)) {
    return known;
  }
  const posted = postedWriteIntent(command);
  if (posted) {
    return {
      artifact: {
        kind: ArtifactKind.PullRequest,
        id: posted.pr ?? "",
        repo: posted.repo,
      },
      kind: PullWriteKind.Posted,
      posted,
    };
  }
}

function namedPullWrite(
  call: CallRecord,
  command: string
): PullWrite | undefined {
  if (replyTool.test(call.name)) {
    return typedReply(call);
  }
  if (!(shellTool.test(call.name) && command.includes("gh api"))) {
    return;
  }
  const found = new Map<string, PullWrite>();
  const variables = new Map<string, string>();
  for (const { words, before } of shellSegments(command)) {
    const assignment =
      words.length === 1 ? literalAssignment.exec(words[0] ?? "") : undefined;
    if (assignment?.[1] && assignment[2] && !variables.has(assignment[1])) {
      variables.set(assignment[1], assignment[2]);
      continue;
    }
    if (!isGhApi(words, before)) {
      continue;
    }
    const args = words
      .slice(2)
      .map((word) =>
        word.replaceAll(
          variable,
          (_, braced: string | undefined, bare: string | undefined) =>
            variables.get(braced ?? bare ?? "") ?? "$"
        )
      );
    const inline = inlineCommentTarget(args);
    const review = reviewTarget(args);
    const target = inline ?? review;
    if (target) {
      const kind = inline ? PullWriteKind.Inline : PullWriteKind.Review;
      found.set(`${target}:${kind}`, {
        artifact: segmentArtifact(target),
        kind,
      });
    } else if (args.some((arg) => arg === "POST" || arg.endsWith("=POST"))) {
      return;
    }
  }
  return unique(found.values());
}

function isGhApi(words: readonly string[], before?: string): boolean {
  return words[0] === "gh" && words[1] === "api" && !before?.includes("$(");
}

function typedReply(call: CallRecord): PullWrite | undefined {
  const repo = str(call.args.repo_full_name);
  const pr = integer(call.args.pr_number);
  if (
    repo &&
    qualifiedRepository.test(repo) &&
    pr &&
    integer(call.args.comment_id)
  ) {
    return {
      artifact: segmentArtifact(`${repo.toLowerCase()}#${pr}`),
      kind: PullWriteKind.Reply,
    };
  }
}

export function pullWriteTarget(write?: PullWrite): Artifact | undefined {
  return write?.artifact.id && write.artifact.repo ? write.artifact : undefined;
}

function pullWriteEffect(
  write: PullWrite,
  result: ResultRecord
): Artifact | undefined {
  if (write.posted) {
    return result.failed || shellFailed(result) || runningShellSession(result)
      ? undefined
      : postedWriteReceipt(write.posted, shellBody(result.text).trim());
  }
  return pullWriteReceipt(write, result) ? write.artifact : undefined;
}

export function pullWriteReceipt(
  write: PullWrite,
  result: ResultRecord
): boolean {
  if (result.failed || shellFailed(result) || runningShellSession(result)) {
    return false;
  }
  if (write.kind === PullWriteKind.Review) {
    const receipt = reviewReceipt(
      { ...result, text: shellBody(result.text) },
      write.artifact
    );
    return !receipt.conflict && Boolean(receipt.effect);
  }
  const target = `${write.artifact.repo}#${write.artifact.id}`;
  const body = shellBody(result.text).trim();
  if (write.kind === PullWriteKind.Inline) {
    return inlineCommentReceipt(body, target) || linkReceipts(body, target);
  }
  return replyIdentity(write, result) !== undefined;
}

function replyIdentity(
  write: PullWrite,
  result: ResultRecord
): number | undefined {
  if (result.failed || shellFailed(result) || runningShellSession(result)) {
    return;
  }
  const json = resultJson(shellBody(result.text).trim());
  const visible = object(json.row.structuredContent ?? json.row);
  const native = isNativeToolCompletion(result);
  const fields = native ? object(result.data.structuredContent) : visible;
  const id = integer(fields.id);
  const target = `${write.artifact.repo}#${write.artifact.id}`;
  if (
    id &&
    id > 0 &&
    !json.repeatedKeys &&
    !(
      fields.error ||
      fields.errors ||
      fields.isError ||
      fields.success === false
    ) &&
    (!native ||
      (result.data.status === "completed" &&
        (visible.id === undefined || integer(visible.id) === id))) &&
    (!fields.html_url || inlineCommentReceipt(JSON.stringify(fields), target))
  ) {
    return id;
  }
}

type PullCall = {
  node: Node;
  pull?: PullEvidence;
  pullWrite?: PullWrite;
  shellPoll?: number;
};

export class PullWriteReceiptTracker {
  private readonly pending = new Map<number, PullCall | null>();
  private readonly replies = new Map<number, number>();

  clear(): void {
    this.pending.clear();
    this.replies.clear();
  }

  replay(call: PullCall, result: ResultRecord): boolean {
    const { node, pullWrite } = call;
    const id = this.replies.get(node.index);
    if (id === undefined || pullWrite?.kind !== PullWriteKind.Reply) {
      return false;
    }
    if (replyIdentity(pullWrite, result) !== id) {
      node.effect = undefined;
      node.effectLine = undefined;
      node.effectVerdict = EffectVerdict.Conflict;
    } else if (
      node.effectVerdict !== EffectVerdict.Conflict &&
      !node.effect &&
      !isNativeToolCompletion(result)
    ) {
      recordWrite(node, pullWrite.artifact, result.line);
    }
    return true;
  }

  observe(call: PullCall, result: ResultRecord): void {
    const { node, pullWrite, shellPoll: poll } = call;
    if (pullWrite?.kind === PullWriteKind.Reply) {
      const reply = replyIdentity(pullWrite, result);
      if (reply !== undefined) {
        this.replies.set(node.index, reply);
      }
      if (isNativeToolCompletion(result)) {
        return;
      }
    }
    const live = runningShellSession(result);
    if ((call.pullWrite || call.pull?.structuredView) && live !== undefined) {
      this.pending.set(live, this.pending.has(live) ? null : call);
      return;
    }
    const owner = poll === undefined ? call : this.pending.get(poll);
    if (poll !== undefined && live === undefined) {
      this.pending.delete(poll);
    }
    if (poll !== undefined && live === undefined && owner?.pull) {
      node.pullHeads = observedPullHeads(owner.pull, result);
    }
    const write = owner?.pullWrite;
    const effect =
      owner &&
      write &&
      owner.node.effectVerdict !== EffectVerdict.Conflict &&
      pullWriteEffect(write, result);
    if (owner && effect) {
      recordWrite(owner.node, effect, result.line);
      if (owner !== call) {
        node.paidPull = effect;
      }
    }
  }
}

function recordWrite(node: Node, artifact: Artifact, line: number): void {
  node.effect = artifact;
  node.effectLine = line;
  node.effectVerdict = EffectVerdict.Verified;
}

function isNativeToolCompletion(result: ResultRecord): boolean {
  return (
    result.data.type === "McpToolCall" || result.data.type === "mcp_tool_call"
  );
}

function runningShellSession(result: ResultRecord): number | undefined {
  return (
    integer(result.data.session_id) ??
    integer(Number(running.exec(result.text)?.[1] ?? Number.NaN))
  );
}

export function shellPoll(call: CallRecord): number | undefined {
  return call.name === "write_stdin" && call.args.chars === ""
    ? integer(call.args.session_id)
    : undefined;
}

function linkReceipts(body: string, target: string): boolean {
  const lines = body.split(lineBreak).filter(Boolean);
  return (
    lines.length > 0 &&
    lines.every((line) => {
      const groups = inlineLink.exec(line.trim())?.groups;
      return groups && `${groups.repo?.toLowerCase()}#${groups.pr}` === target;
    })
  );
}

function reviewTarget(args: readonly string[]): string | undefined {
  if (
    !args.some(
      (arg, i) =>
        arg === "-XPOST" ||
        arg === "--method=POST" ||
        ((arg === "-X" || arg === "--method") && args[i + 1] === "POST")
    )
  ) {
    return;
  }
  return unique(
    args.flatMap((arg) => {
      const parts = reviewEndpoint.exec(arg)?.groups;
      return parts ? [`${parts.repo?.toLowerCase()}#${parts.pr}`] : [];
    })
  );
}

const qualifiedRepository = /^[\w.-]+\/[\w.-]+$/;
const replyTool =
  /(?:^|__)(?:_reply_to_review_comment|github_reply_to_review_comment)$/;
const shellTool = /^(?:bash|exec_command|shell_command|local_shell_call)$/i;
const literalAssignment = /^([A-Za-z_]\w*)=([A-Za-z0-9][\w./-]*)$/;
const variable = /\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g;
const running = /^Process running with session ID (\d+)\s*$/m;
const reviewEndpoint =
  /^\/?repos\/(?<repo>[\w.-]+\/[\w.-]+)\/pulls\/(?<pr>[1-9]\d*)\/reviews$/;
const inlineLink =
  /^https:\/\/github\.com\/(?<repo>[\w.-]+\/[\w.-]+)\/pull\/(?<pr>[1-9]\d*)#discussion_r[1-9]\d*$/i;
const lineBreak = /\r?\n/;

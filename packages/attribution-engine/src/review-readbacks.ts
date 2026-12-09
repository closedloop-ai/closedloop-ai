import { EffectVerdict } from "./effects.ts";
import { type Artifact, artifactKey } from "./evidence-terms.ts";
import { shellBody } from "./git-command.ts";
import type { Node } from "./graph-model.ts";
import type { CallRecord, ResultRecord } from "./model.ts";
import { resultJson } from "./result-json.ts";
import { terminalReview, typedPull } from "./review-evidence.ts";
import { integer, items, object, str } from "./transcript-fields.ts";

export class ReviewReadbacks {
  private readonly calls = new Map<number, ReviewInvocation>();
  private readonly reviews = new Map<string, ReviewInvocation | null>();

  clear(): void {
    this.calls.clear();
    this.reviews.clear();
  }

  call(call: CallRecord, node: Node): void {
    if (
      !(connectorReview.test(call.name) || connectorReadback.test(call.name))
    ) {
      return;
    }
    const target = typedPull(
      call.args.pr_number,
      str(call.args.repo_full_name)
    );
    const submit =
      connectorReview.test(call.name) &&
      submittedAction.has(str(call.args.action) ?? "");
    const prior = this.calls.get(node.index);
    if (prior) {
      if (
        !target ||
        artifactKey(prior.target) !== artifactKey(target) ||
        prior.submit !== submit
      ) {
        invalidate(prior);
      }
    } else if (target && (submit || connectorReadback.test(call.name))) {
      this.calls.set(node.index, { target, node, submit });
    }
  }

  result(result: ResultRecord, node: Node): void {
    const call = this.calls.get(node.index);
    if (!call || call.invalid) {
      return;
    }
    if (result.failed) {
      invalidate(call);
      return;
    }
    const native =
      result.data.type === "McpToolCall" ||
      result.data.type === "mcp_tool_call";
    const output = resultJson(shellBody(result.text).trim());
    if (output.repeatedKeys) {
      invalidate(call);
      return;
    }
    if (call.submit) {
      this.acknowledge(call, native, result, output.row);
    } else if (!(native || node.failed)) {
      this.readback(call, output.row, result.line);
    }
  }

  private acknowledge(
    call: ReviewInvocation,
    native: boolean,
    result: ResultRecord,
    row: Record<string, unknown>
  ): void {
    const body = native ? object(result.data.structuredContent) : row;
    const id = body.success === true ? integer(body.review_id) : undefined;
    if (!id || id < 1 || (native && result.data.status !== "completed")) {
      return;
    }
    const prior = native ? call.nativeId : call.outputId;
    if (prior !== undefined && id !== prior) {
      invalidate(call);
    }
    if (native) {
      call.nativeId = id;
    } else {
      call.outputId = id;
    }
    if (call.nativeId && call.outputId && call.nativeId !== call.outputId) {
      invalidate(call);
    }
    if (!call.invalid && call.nativeId === id && call.outputId === id) {
      const key = reviewKey(call.target, id);
      const saved = this.reviews.get(key);
      this.reviews.set(
        key,
        saved === undefined || saved === call ? call : null
      );
    }
  }

  private readback(
    call: ReviewInvocation,
    row: Record<string, unknown>,
    line: number
  ): void {
    if (row.error || row.errors || row.isError) {
      return;
    }
    for (const comment of items(row.comments).map(object)) {
      const id = integer(comment.id);
      const expected = `https://github.com/${call.target.repo}/pull/${call.target.id}#pullrequestreview-${id}`;
      if (
        !id ||
        comment.url !== expected ||
        !terminalReview.has(str(comment.review) ?? "")
      ) {
        continue;
      }
      const owner = this.reviews.get(reviewKey(call.target, id));
      if (
        owner &&
        !owner.invalid &&
        !owner.node.failed &&
        owner.node.line < call.node.line &&
        !owner.node.effect &&
        owner.node.effectVerdict !== EffectVerdict.Conflict
      ) {
        owner.node.effect = owner.target;
        owner.node.effectLine = line;
        owner.node.effectVerdict = EffectVerdict.Verified;
        owner.readbackLine = line;
      }
    }
  }
}

type ReviewInvocation = {
  target: Artifact;
  node: Node;
  submit: boolean;
  nativeId?: number;
  outputId?: number;
  invalid?: true;
  readbackLine?: number;
};

function reviewKey(target: Artifact, id: number): string {
  return `${artifactKey(target)}:${id}`;
}

function invalidate(call: ReviewInvocation): void {
  call.invalid = true;
  if (
    call.readbackLine !== undefined &&
    call.node.effectLine === call.readbackLine
  ) {
    call.node.effect = undefined;
    call.node.effectLine = undefined;
    call.node.effectVerdict = EffectVerdict.Conflict;
  }
}

const connectorReview = /(?:^|__)github_add_review_to_pr$/;
const connectorReadback = /(?:^|__)github_fetch_pr_comments$/;
const submittedAction = new Set(["APPROVE", "COMMENT", "REQUEST_CHANGES"]);

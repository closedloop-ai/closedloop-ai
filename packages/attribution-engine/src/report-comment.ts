import { z } from "zod";
import { artifactKey } from "./evidence-terms.ts";
import { shellBody, shellFailed } from "./git-command.ts";
import type { Node } from "./graph-model.ts";
import type { ResultRecord } from "./model.ts";
import { inlineCommentReceipt, inlineCommentTarget } from "./pull-comment.ts";
import { pullUrl, viewIdentity } from "./pull-identity.ts";
import { resultJson } from "./result-json.ts";
import { namedBranchValue } from "./segment-prompts.ts";
import type { ShellSegment } from "./shell-segments.ts";
import { decode, integer, str } from "./transcript-fields.ts";

export type CommentCall = {
  pullView?: true;
  commentRead?: string;
  commentPost?: BatchCall;
  inlinePost?: string;
};

type BatchCall = {
  target: string;
  body: string;
  locations: ReadonlySet<string>;
};

type Posted = BatchCall & { node: Node; previous?: Posted };

export class CommentReadbacks {
  private readonly heads = new Map<string, string | null>();
  private readonly posted = new Map<string, Posted>();
  private readonly attempted = new Map<string, Posted>();

  clear(): void {
    this.heads.clear();
    this.posted.clear();
    this.attempted.clear();
  }

  view(node: Node, result: ResultRecord): void {
    const observed = viewIdentity(result);
    const found = observed?.[0];
    const request = node.target;
    const { row, repeatedKeys } = resultJson(shellBody(result.text));
    const branch = namedBranchValue(str(row.headRefName));
    if (
      repeatedKeys ||
      !(request && found?.repo && branch) ||
      request.id !== found.id ||
      (request.repo && request.repo !== found.repo) ||
      integer(row.number) !== Number(found.id) ||
      !observed?.every((item) => artifactKey(item) === artifactKey(found))
    ) {
      return;
    }
    const key = `${found.repo}#${found.id}`;
    const previous = this.heads.get(key);
    this.heads.set(
      key,
      previous === undefined || previous === branch ? branch : null
    );
  }

  inlinePost(target: string, result: ResultRecord): string | undefined {
    const branch = this.heads.get(target);
    if (branch && inlineCommentReceipt(shellBody(result.text), target)) {
      return branch;
    }
  }

  post(node: Node, call: BatchCall, result: ResultRecord): void {
    this.posted.delete(call.target);
    const previous = this.attempted.get(call.target);
    this.attempted.delete(call.target);
    const count = Number(
      batchAccepted.exec(shellBody(result.text).trim())?.[1]
    );
    if (node.failed || shellFailed(result) || count !== call.locations.size) {
      this.attempted.set(call.target, { ...call, node });
    } else if (count > 0) {
      this.posted.set(call.target, { ...call, node, previous });
    }
  }

  read(
    target: string,
    line: number,
    result: ResultRecord,
    includesBody: (post: string, body: string) => boolean
  ):
    | { post: Node; branch: string; bodies: string[]; retryOf?: Node }
    | undefined {
    const post = this.posted.get(target);
    const branch = this.heads.get(target);
    if (
      !(post && branch) ||
      shellFailed(result) ||
      (post.node.resultLine ?? line) >= line
    ) {
      return;
    }
    const rows = comments.safeParse(decode(shellBody(result.text))).data;
    if (!rows || new Set(rows.map(({ id }) => id)).size !== rows.length) {
      return;
    }
    const matched = new Map<string, string>();
    for (const { path, line: number, body } of rows) {
      const key = location(path, String(number));
      if (!(post.locations.has(key) && includesBody(post.body, body))) {
        continue;
      }
      if (matched.has(key)) {
        return;
      }
      matched.set(key, body);
    }
    if (matched.size === post.locations.size) {
      this.posted.delete(target);
      const bodies = [...matched.values()];
      return {
        post: post.node,
        branch,
        bodies,
        retryOf: samePayload(post.previous, matched, includesBody)
          ? post.previous?.node
          : undefined,
      };
    }
  }
}

export function commentCall(
  segments: readonly ShellSegment[],
  command: string
): CommentCall {
  const active = segments.filter(({ words }) => words[0] !== "cd");
  const [only] = active;
  if (only && active.length === 1) {
    const [executable, action, verb, target] = only.words;
    if (
      executable === "gh" &&
      action === "pr" &&
      verb === "view" &&
      (pullUrl(target ?? "") || pullNumber.test(target ?? "")) &&
      only.words.some((word) => word.split(",").includes("headRefName"))
    ) {
      return { pullView: true };
    }
    const read = commentRead(only.words);
    if (read) {
      return { commentRead: read };
    }
  }
  return { commentPost: commentBatch(active, command) };
}

function commentBatch(
  segments: readonly ShellSegment[],
  body: string
): BatchCall | undefined {
  const posts = segments.flatMap(({ words }) => {
    const [bin, api] = words;
    const target =
      bin && cliToken.test(bin) && api === "api"
        ? inlineCommentTarget(words.slice(2))
        : undefined;
    return target ? [target] : [];
  });
  const [target] = posts;
  if (!(target && posts.length === 1)) {
    return;
  }
  const places = segments.flatMap(({ words }) => {
    const [operation, path, line, material] = words;
    return operation === "post_comment" &&
      path &&
      line &&
      pullNumber.test(line) &&
      material &&
      words.length === 4
      ? [location(path, line)]
      : [];
  });
  if (places.length && new Set(places).size === places.length) {
    return { target, body, locations: new Set(places) };
  }
}

function commentRead(words: readonly string[]): string | undefined {
  const [bin, api, path] = words;
  const found = path && inlineReadEndpoint.exec(path);
  if (
    bin &&
    cliToken.test(bin) &&
    api === "api" &&
    found?.[1] &&
    found[2] &&
    !words.slice(3).some((word) => mutatingFlag.test(word))
  ) {
    return `${found[1].toLowerCase()}#${found[2]}`;
  }
}

function samePayload(
  previous: Posted | undefined,
  matched: ReadonlyMap<string, string>,
  includesBody: (post: string, body: string) => boolean
): boolean {
  return Boolean(
    previous &&
      previous.locations.size === matched.size &&
      [...matched].every(
        ([key, body]) =>
          previous.locations.has(key) && includesBody(previous.body, body)
      )
  );
}

function location(path: string, line: string): string {
  return JSON.stringify([path, line]);
}

const comments = z
  .array(
    z.object({
      id: z.number().int().positive(),
      path: z.string().min(1),
      line: z.number().int().positive().nullable(),
      body: z.string(),
    })
  )
  .max(1000);
const pullNumber = /^[1-9]\d*$/;
const cliToken = /^(?:gh|\$[a-zA-Z_]\w*|\/(?:[\w.-]+\/)+gh)$/;
const inlineReadEndpoint =
  /^\/?repos\/([\w.-]+\/[\w.-]+)\/pulls\/([1-9]\d*)\/comments$/;
const mutatingFlag =
  /^(?:-X|--method|-f|-F|--field|--raw-field|--input)(?:$|=)/;
const batchAccepted = /^posted(?:[ \t]+|=)([1-9]\d*)$/;

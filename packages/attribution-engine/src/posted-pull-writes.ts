import { type Artifact, ArtifactKind } from "./evidence-terms.ts";
import { terminalReview } from "./review-evidence.ts";
import { shellSegments } from "./shell-segments.ts";
import { decode, integer, object, str } from "./transcript-fields.ts";

export const PostedForm = {
  Comment: "comment",
  Review: "review",
  ApiComment: "api_comment",
  ApiReply: "api_reply",
  ApiReview: "api_review",
  ApiCommentEdit: "api_comment_edit",
} as const;
export type PostedForm = (typeof PostedForm)[keyof typeof PostedForm];

export type PostedWrite = {
  form: PostedForm;
  repo?: string;
  pr?: string;
  subject?: string;
  mixed?: true;
};

export function postedWriteIntent(
  command: string,
  cwd?: string
): PostedWrite | undefined {
  const segments = shellSegments(command, cwd).map(({ words }) =>
    dropAssignments(words)
  );
  const writes: PostedWrite[] = [];
  for (const words of segments) {
    if (words[0] !== "gh") {
      continue;
    }
    if (commentRead(words) || words.includes("--dry-run")) {
      return;
    }
    const write = cliWrite(words) ?? apiWrite(words);
    if (write) {
      writes.push(write);
    }
  }
  return agreed(writes);
}

export function readsPullComments(command: string, cwd?: string): boolean {
  return shellSegments(command, cwd).some(({ words }) => {
    const call = dropAssignments(words);
    return call[0] === "gh" && commentRead(call);
  });
}

export function agreed(
  writes: readonly PostedWrite[]
): PostedWrite | undefined {
  const [first] = writes;
  if (!first) {
    return;
  }
  const repos = new Set(writes.flatMap(({ repo }) => (repo ? [repo] : [])));
  const pulls = new Set(writes.flatMap(({ pr }) => (pr ? [pr] : [])));
  if (repos.size > 1 || pulls.size > 1) {
    return;
  }
  const forms = new Set(writes.map(({ form }) => form));
  const subjects = new Set(writes.map(({ subject }) => subject));
  const write: PostedWrite = {
    form: forms.size === 1 ? first.form : PostedForm.ApiComment,
    repo: [...repos][0],
    pr: [...pulls][0],
    subject: subjects.size === 1 ? first.subject : undefined,
  };
  if (forms.size > 1) {
    write.mixed = true;
  }
  return write;
}

export function postedWriteReceipt(
  write: PostedWrite,
  text: string
): Artifact | undefined {
  if (failure.test(text)) {
    return;
  }
  const proofs = [...objectProofs(text, write), ...urlProofs(text, write)];
  const pulls = new Set(proofs.map(({ repo, pr }) => `${repo}#${pr}`));
  const [proof] = proofs;
  if (
    !proof ||
    pulls.size !== 1 ||
    (write.repo && write.repo !== proof.repo) ||
    (write.pr && write.pr !== proof.pr)
  ) {
    return;
  }
  return { kind: ArtifactKind.PullRequest, repo: proof.repo, id: proof.pr };
}

type Proof = { repo: string; pr: string };

function objectProofs(text: string, write: PostedWrite): Proof[] {
  const proofs: Proof[] = [];
  for (const row of jsonRows(text)) {
    const id = integer(row.id);
    if (!id || id < 1 || row.errors || row.documentation_url) {
      continue;
    }
    const web = webUrl.exec(str(row.html_url) ?? "")?.groups;
    const api = apiUrl.exec(str(row.pull_request_url) ?? "")?.groups;
    const repo = (web?.repo ?? api?.repo)?.toLowerCase();
    const pr = web?.pr ?? api?.pr;
    if (
      !(repo && pr) ||
      (web && api && (web.repo?.toLowerCase() !== repo || api.pr !== pr)) ||
      (web && !fragmentFits(write, web.fragment)) ||
      (write.subject && !subjectFits(write, String(id), row)) ||
      (reviewForm(write) && !terminalReview.has(str(row.state) ?? ""))
    ) {
      continue;
    }
    proofs.push({ repo, pr });
  }
  return proofs;
}

function urlProofs(text: string, write: PostedWrite): Proof[] {
  return text.split(lineBreak).flatMap((line) => {
    const web = webUrl.exec(line.trim())?.groups;
    if (
      !(web?.repo && web.pr) ||
      write.form === PostedForm.ApiCommentEdit ||
      write.form === PostedForm.ApiReview ||
      !fragmentFits(write, web.fragment)
    ) {
      return [];
    }
    return [{ repo: web.repo.toLowerCase(), pr: web.pr }];
  });
}

function jsonRows(text: string): Record<string, unknown>[] {
  const whole = decode(text.trim());
  const values = whole === undefined ? lineValues(text) : [whole];
  return values.flatMap((value) =>
    Array.isArray(value) ? [] : [object(value)]
  );
}

function lineValues(text: string): unknown[] {
  return text.split(lineBreak).flatMap((line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) {
      return [];
    }
    const value = decode(trimmed);
    return value === undefined ? [] : [value];
  });
}

function fragmentFits(write: PostedWrite, fragment?: string): boolean {
  switch (write.form) {
    case PostedForm.Comment:
      return fragment === "issuecomment-";
    case PostedForm.Review:
    case PostedForm.ApiReview:
      return fragment === "pullrequestreview-";
    default:
      return fragment === "discussion_r" || write.mixed === true;
  }
}

function subjectFits(
  write: PostedWrite,
  id: string,
  row: Record<string, unknown>
): boolean {
  if (write.form === PostedForm.ApiReply) {
    const parent = integer(row.in_reply_to_id);
    return parent === undefined || String(parent) === write.subject;
  }
  return id === write.subject;
}

function reviewForm(write: PostedWrite): boolean {
  return (
    write.form === PostedForm.Review || write.form === PostedForm.ApiReview
  );
}

function cliWrite(words: readonly string[]): PostedWrite | undefined {
  const [, group, verb, ...args] = words;
  if (
    group !== "pr" ||
    !(verb === "comment" || verb === "review") ||
    args.some((arg) => browserFlags.has(arg))
  ) {
    return;
  }
  let repo: string | undefined;
  const operands: string[] = [];
  const rest = args.values();
  for (const arg of rest) {
    const flag = repoFlag.exec(arg);
    if (flag) {
      repo = repoName.exec(flag[1] ?? rest.next().value ?? "")?.[1];
      if (!repo) {
        return;
      }
    } else if (cliValueFlags.has(arg)) {
      rest.next();
    } else if (!arg.startsWith("-")) {
      operands.push(arg);
    }
  }
  const target = cliTarget(operands, repo?.toLowerCase());
  return (
    target && {
      form: verb === "comment" ? PostedForm.Comment : PostedForm.Review,
      ...target,
    }
  );
}

function cliTarget(
  operands: readonly string[],
  repo: string | undefined
): { repo?: string; pr?: string } | undefined {
  const [operand, extra] = operands;
  if (extra !== undefined) {
    return;
  }
  if (operand === undefined) {
    return { repo };
  }
  const url = publicPull.exec(operand);
  const named = url?.[1]?.toLowerCase();
  if (named && url?.[2]) {
    return repo && repo !== named ? undefined : { repo: named, pr: url[2] };
  }
  const number = pullNumber.exec(operand)?.[1];
  return number ? { repo, pr: number } : undefined;
}

function apiWrite(words: readonly string[]): PostedWrite | undefined {
  if (words[1] !== "api") {
    return;
  }
  const call = apiCall(words.slice(2));
  if (!(call && writeMethods.has(call.method))) {
    return;
  }
  for (const [pattern, form, methods] of apiForms) {
    const parts = pattern.exec(call.path)?.groups;
    if (parts && methods.has(call.method)) {
      return {
        form,
        repo: placeholder.test(parts.repo ?? "")
          ? undefined
          : parts.repo?.toLowerCase(),
        pr: parts.pr,
        subject: parts.subject,
      };
    }
  }
}

function commentRead(words: readonly string[]): boolean {
  const [, group, verb, ...args] = words;
  if (group === "pr" && verb === "view") {
    return args.some(
      (arg, index) =>
        arg === "--comments" ||
        ((arg === "--json" || arg.startsWith("--json=")) &&
          commentFields.test(
            arg === "--json" ? (args[index + 1] ?? "") : arg.slice(7)
          ))
    );
  }
  if (group !== "api") {
    return false;
  }
  const call = apiCall(words.slice(2));
  return Boolean(
    call &&
      (call.path === "graphql" ||
        (!writeMethods.has(call.method) && commentPath.test(call.path)))
  );
}

function apiCall(
  args: readonly string[]
): { method: string; path: string } | undefined {
  let method: string | undefined;
  let fields = false;
  let path: string | undefined;
  const rest = args.values();
  for (const arg of rest) {
    const explicit = methodFlag.exec(arg);
    if (explicit) {
      method = (explicit[1] ?? rest.next().value ?? "").toUpperCase();
    } else if (fieldFlag.test(arg)) {
      fields = true;
      if (separateValue.test(arg)) {
        rest.next();
      }
    } else if (apiValueFlags.has(arg)) {
      rest.next();
    } else if (!arg.startsWith("-") && path === undefined) {
      path = arg.replace(leadingSlash, "").replace(queryString, "");
    }
  }
  if (!path) {
    return;
  }
  return { method: method ?? (fields ? "POST" : "GET"), path };
}

function dropAssignments(words: readonly string[]): readonly string[] {
  const start = words.findIndex((word) => !assignment.test(word));
  return start <= 0 ? words : words.slice(start);
}

const post = new Set(["POST"]);
const put = new Set(["PUT"]);
const patch = new Set(["PATCH"]);
const writeMethods = new Set(["POST", "PATCH", "PUT"]);
const ownerRepo = String.raw`(?<repo>[\w.-]+\/[\w.-]+|\{owner\}\/\{repo\})`;
const apiForms: [RegExp, PostedForm, ReadonlySet<string>][] = [
  [
    new RegExp(
      String.raw`^repos\/${ownerRepo}\/pulls\/(?<pr>[1-9]\d*)\/comments$`
    ),
    PostedForm.ApiComment,
    post,
  ],
  [
    new RegExp(
      String.raw`^repos\/${ownerRepo}\/pulls\/(?<pr>[1-9]\d*)\/comments\/(?<subject>[1-9]\d*)\/replies$`
    ),
    PostedForm.ApiReply,
    post,
  ],
  [
    new RegExp(
      String.raw`^repos\/${ownerRepo}\/pulls\/(?<pr>[1-9]\d*)\/reviews$`
    ),
    PostedForm.ApiReview,
    post,
  ],
  [
    new RegExp(
      String.raw`^repos\/${ownerRepo}\/pulls\/(?<pr>[1-9]\d*)\/reviews\/(?<subject>[1-9]\d*)$`
    ),
    PostedForm.ApiReview,
    put,
  ],
  [
    new RegExp(
      String.raw`^repos\/${ownerRepo}\/pulls\/(?<pr>[1-9]\d*)\/reviews\/(?<subject>[1-9]\d*)\/events$`
    ),
    PostedForm.ApiReview,
    post,
  ],
  [
    new RegExp(
      String.raw`^repos\/${ownerRepo}\/pulls\/comments\/(?<subject>[1-9]\d*)$`
    ),
    PostedForm.ApiCommentEdit,
    patch,
  ],
];
const placeholder = /^\{owner\}\/\{repo\}$/;
const commentPath = /\/(?:comments|reviews|replies)(?:\/|$)/;
const commentFields = /(?:^|,)\s*(?:comments|reviews|latestReviews)\s*(?:,|$)/;
const webUrl =
  /^https:\/\/github\.com\/(?<repo>[\w.-]+\/[\w.-]+)\/pull\/(?<pr>[1-9]\d*)#(?<fragment>issuecomment-|discussion_r|pullrequestreview-)[1-9]\d*$/i;
const apiUrl =
  /^https:\/\/api\.github\.com\/repos\/(?<repo>[\w.-]+\/[\w.-]+)\/pulls\/(?<pr>[1-9]\d*)$/i;
const failure = /\(HTTP [45]\d\d\)|^gh: |^GraphQL: |"documentation_url"\s*:/m;
const publicPull =
  /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\/?$/i;
const pullNumber = /^#?([1-9]\d*)$/;
const repoFlag = /^(?:-R|--repo)(?:=(.*))?$/;
const repoName = /^(?:github\.com\/)?([\w.-]+\/[\w.-]+)$/i;
const browserFlags = new Set(["--web", "-w"]);
const cliValueFlags = new Set(["--body", "-b", "--body-file", "-F"]);
const methodFlag = /^(?:-X|--method)(?:=?([A-Za-z]+))?$/;
const fieldFlag = /^(?:-f|-F|--field|--raw-field|--input)(?:=|$)|^-[fF].+/;
const separateValue = /^(?:-f|-F|--field|--raw-field|--input)$/;
const apiValueFlags = new Set([
  "-H",
  "--header",
  "-q",
  "--jq",
  "-t",
  "--template",
  "--hostname",
  "--cache",
  "-p",
  "--preview",
]);
const assignment = /^[A-Za-z_]\w*=/;
const leadingSlash = /^\//;
const queryString = /\?.*$/;
const lineBreak = /\r?\n/;

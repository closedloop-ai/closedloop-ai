import { compressedPushDestination } from "./compressed-receipts.ts";
import { type Artifact, ArtifactKind, stablePath } from "./evidence-terms.ts";
import { literalGit, shellBody, shellFailed } from "./git-command.ts";
import type { Node } from "./graph-model.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import type { ResultRecord } from "./model.ts";
import { githubRepository } from "./pull-identity.ts";
import { unique } from "./segment-events.ts";
import { namedBranchValue } from "./segment-prompts.ts";
import { type ShellSegment, shellSegments } from "./shell-segments.ts";
import { str } from "./transcript-fields.ts";

export function publicationReceipt(
  target: string | undefined,
  result: ResultRecord
): string | undefined {
  if (!target || result.failed || shellFailed(result)) {
    return;
  }
  const texts = [shellBody(result.text), str(result.data.stdout) ?? ""];
  const branch = unique(
    texts.flatMap((text) =>
      Array.from(text.matchAll(refTransition), (match) => match.groups?.to)
    )
  );
  return branch === target ? branch : undefined;
}

export function publicationRepository(
  result: ResultRecord
): string | null | undefined {
  const texts = [shellBody(result.text), str(result.data.stdout) ?? ""];
  const repos = new Set(
    texts.flatMap((body) =>
      Array.from(body.matchAll(pushDestination), ([, url]) =>
        githubRepository(url?.replace(bareGithubRemote, "git@github.com:"))
      ).filter((repo) => repo !== undefined)
    )
  );
  return repos.size > 1 ? null : repos.values().next().value;
}

export function hostedPublicationReceipt(
  target: string | undefined,
  result: ResultRecord,
  node?: Pick<Node, "publishedObject">
): string | undefined {
  const receipt =
    receiptFeatures.codeHostPushOnly && foreignPushDestination(result)
      ? undefined
      : publicationReceipt(target, result);
  if (
    node &&
    receipt &&
    receiptFeatures.evenSplit &&
    resultFromObject(result)
  ) {
    node.publishedObject = true;
  }
  return receipt;
}

export function foreignPushDestination(result: ResultRecord): boolean {
  const destinations = [
    shellBody(result.text),
    str(result.data.stdout) ?? "",
  ].flatMap((body) =>
    Array.from(body.matchAll(pushDestination), ([, url]) => url ?? "")
  );
  return (
    destinations.length > 0 &&
    destinations.every(
      (url) =>
        !githubRepository(url.replace(bareGithubRemote, "git@github.com:"))
    )
  );
}

const bareGithubRemote = /^github\.com:/i;
const pushDestination = /^To (\S+)\s*$/gm;
export type GitPublication = {
  cwd?: string;
  remote: string;
  source?: string;
  branch?: string;
  derived?: { prefixLength: number; suffix: string };
  proven?: true;
  compressed?: true;
  cdChain?: true;
};

export type PublicationContext = {
  current?: string;
  foreignOrigin?: boolean;
};

export function publicationCommand(
  command: string,
  cwd?: string,
  others = false
): GitPublication | undefined {
  const literal = literalPublication(command, cwd, others);
  if (literal || !receiptFeatures.provenPush) {
    return literal;
  }
  return provenPublication(command, cwd);
}

function literalPublication(
  command: string,
  cwd: string | undefined,
  others: boolean
): GitPublication | undefined {
  const plain = mentionsPush.test(command);
  const chained = receiptFeatures.chainedPushRef && endsInPush.test(command);
  if (!(plain || chained)) {
    return;
  }
  const segments = shellSegments(command, cwd);
  const found = segmentPublication(segments, others);
  if (found && receiptFeatures.chainedPushRef && cdChainPush(found, segments)) {
    return { ...found, cdChain: true };
  }
  return plain ? found : undefined;
}

function segmentPublication(
  segments: readonly ShellSegment[],
  others: boolean
): GitPublication | undefined {
  const literals = new Map<string, string | null>();
  const reads = new Set<string>();
  let found: GitPublication | undefined;
  let foreign = false;
  for (const segment of segments) {
    const git = publicationGit(segment);
    if (git?.args[0] === "push") {
      if (found) {
        return;
      }
      found = segment.compressed
        ? compressedPush(git, literals, reads)
        : pushArguments(git, literals, reads);
      if (!found) {
        return;
      }
    } else if (!publicationCompanion(segment, git?.args, literals, reads)) {
      if (!others) {
        return;
      }
      foreign = true;
    }
  }
  return foreign && found?.derived ? undefined : found;
}

function cdChainPush(
  found: GitPublication,
  segments: readonly ShellSegment[]
): boolean {
  return Boolean(
    found.compressed &&
      !found.branch &&
      found.cwd &&
      segments.length > 1 &&
      segments
        .slice(0, -1)
        .every(({ words }) => words[0] === "cd" && words.length === 2) &&
      segments.slice(1).every(({ before }) => before === "&&")
  );
}

type PublicationGit = { args: readonly string[]; cwd?: string };

function publicationGit({
  words,
  cwd,
  before,
}: ShellSegment): PublicationGit | undefined {
  if (before?.endsWith("$(")) {
    return;
  }
  const start = words.findIndex((word) => !assignment.test(word));
  if (words[start] !== "git") {
    return;
  }
  const sameDirectory = words[start + 1] !== "-C";
  return {
    args: words.slice(start + (sameDirectory ? 1 : 3)),
    cwd: sameDirectory ? cwd : stablePath(words[start + 2] ?? "", cwd),
  };
}

function publicationCompanion(
  { words, before }: ShellSegment,
  git: readonly string[] | undefined,
  literals: Map<string, string | null>,
  reads: Set<string>
): boolean {
  const [first, ...args] = words;
  const substitution = before && boundedRead.exec(before)?.[1];
  if (substitution) {
    if (
      first !== "cat" ||
      args.length !== 1 ||
      !safeReadPath.test(args[0] ?? "") ||
      literals.has(substitution) ||
      reads.has(substitution)
    ) {
      return false;
    }
    reads.add(substitution);
    return true;
  }
  const binding = words.length === 1 ? assignment.exec(first ?? "") : undefined;
  if (binding?.[1]) {
    const [_, key, value] = binding;
    if (reads.has(key) || literals.has(key)) {
      return false;
    }
    literals.set(key, literalRef.test(value ?? "") ? (value ?? null) : null);
    return true;
  }
  if (git) {
    return readOnlyGit.has(git[0] ?? "");
  }
  return Boolean(first && companionCommands.has(first));
}

function pushArguments(
  git: PublicationGit,
  literals: ReadonlyMap<string, string | null>,
  reads: ReadonlySet<string>
): GitPublication | undefined {
  const args = git.args.slice(1);
  if (args.some((arg) => stoppedPush.test(arg) || shortDryRun.test(arg))) {
    return;
  }
  const redirect = args.findIndex((arg) => redirection.test(arg));
  const [remote, refspec, extra] = args
    .slice(0, redirect < 0 ? undefined : redirect)
    .filter((arg) => !arg.startsWith("-"));
  if (
    !(remote && refspec) ||
    extra ||
    !(remote === "origin" || githubRepository(remote))
  ) {
    return;
  }
  const split = refspec.indexOf(":");
  const rawSource = split < 0 ? refspec : refspec.slice(0, split);
  const rawTarget = split < 0 ? refspec : refspec.slice(split + 1);
  const resolve = (value: string) =>
    value
      .replaceAll(
        variable,
        (_match, braced, bare) => literals.get(braced ?? bare) ?? "$"
      )
      .replace(headPrefix, "");
  const source = resolve(rawSource.replace(forcePrefix, ""));
  const branch = namedBranchValue(resolve(rawTarget));
  if (literalRef.test(source) && branch && branch !== "HEAD") {
    return { cwd: git.cwd, remote, source, branch };
  }
  const derived = derivedRef.exec(rawTarget);
  const sourceVariable = sourceVariableRef.exec(rawSource)?.[1];
  if (
    sourceVariable &&
    reads.has(sourceVariable) &&
    derived?.[1] === sourceVariable &&
    derived[3]
  ) {
    return {
      cwd: git.cwd,
      remote,
      derived: { prefixLength: Number(derived[2]), suffix: derived[3] },
    };
  }
}

export function verifiedPublication(
  publication: GitPublication,
  result: ResultRecord,
  origin?: string,
  context: PublicationContext = {}
): Artifact | undefined {
  if (result.failed || shellFailed(result) || result.data.session_id != null) {
    return;
  }
  if (publication.proven) {
    return provenBranch(result, origin);
  }
  if (publication.compressed) {
    return (
      (publication.branch
        ? nativePublication(publication, result, origin)
        : undefined) ??
      (receiptFeatures.provenPush ? provenBranch(result, origin) : undefined) ??
      compressedBranch(publication, result, origin, context)
    );
  }
  return nativePublication(publication, result, origin);
}

function nativePublication(
  publication: GitPublication,
  result: ResultRecord,
  origin?: string
): Artifact | undefined {
  const repo = publicationRepository(result);
  const expectedRepo =
    publication.remote === "origin"
      ? origin
      : githubRepository(publication.remote);
  if (!repo || (expectedRepo && expectedRepo !== repo)) {
    return;
  }
  const branch = unique(
    [shellBody(result.text), str(result.data.stdout) ?? ""]
      .flatMap((text) => [...text.matchAll(refTransition)])
      .map(({ groups }) => {
        const { start, end, from, to } = groups ?? {};
        return from &&
          to &&
          !(start && end && sameObject(start, end)) &&
          matchesPublication(publication, from, to)
          ? to
          : undefined;
      })
  );
  if (branch && publicationReceipt(branch, result)) {
    return { kind: ArtifactKind.Branch, id: branch, repo };
  }
}

function compressedBranch(
  publication: GitPublication,
  result: ResultRecord,
  origin: string | undefined,
  { current, foreignOrigin }: PublicationContext
): Artifact | undefined {
  const destination = compressedPushDestination(result);
  const expected =
    publication.branch ?? (publication.cdChain ? destination : current);
  if (
    publication.remote !== "origin" ||
    foreignOrigin ||
    !expected ||
    destination !== expected
  ) {
    return;
  }
  return {
    kind: ArtifactKind.Branch,
    id: destination,
    ...(origin && { repo: origin }),
  };
}

function compressedPush(
  git: PublicationGit,
  literals: ReadonlyMap<string, string | null>,
  reads: ReadonlySet<string>
): GitPublication | undefined {
  const args = git.args.slice(1);
  if (args.some((arg) => stoppedPush.test(arg) || shortDryRun.test(arg))) {
    return;
  }
  const positional = args.filter((arg) => !arg.startsWith("-"));
  if (
    positional.length === 0 ||
    (positional.length === 1 && positional[0] === "origin")
  ) {
    return { cwd: git.cwd, remote: "origin", compressed: true };
  }
  const named = pushArguments(git, literals, reads);
  return named && !named.derived && named.remote === "origin"
    ? { ...named, compressed: true }
    : undefined;
}

function matchesPublication(
  publish: GitPublication,
  from: string,
  to: string
): boolean {
  if (publish.derived) {
    const { prefixLength, suffix } = publish.derived;
    return (
      fullObject.test(from) &&
      to === `proof/${from.slice(0, prefixLength)}${suffix}`
    );
  }
  return (
    from.replace(headPrefix, "") === publish.source && to === publish.branch
  );
}

function sameObject(a: string, b: string): boolean {
  return (
    a.toLowerCase().startsWith(b.toLowerCase()) ||
    b.toLowerCase().startsWith(a.toLowerCase())
  );
}

export function localBranchDeletion(
  command: string,
  cwd?: string
): string | undefined {
  const { args } = literalGit(command, cwd) ?? {};
  if (
    args?.length === 3 &&
    args[0] === "branch" &&
    deletionFlags.has(args[1] ?? "")
  ) {
    return namedBranchValue(args[2]);
  }
}

export function deletedLocalBranch(
  name: string,
  result: ResultRecord
): string | undefined {
  if (result.failed || shellFailed(result)) {
    return;
  }
  const deleted = unique(
    [shellBody(result.text), str(result.data.stdout) ?? ""].flatMap((text) =>
      Array.from(text.matchAll(refDeletion), (match) => match[1])
    )
  );
  return name && name === deleted ? name : undefined;
}

const mentionsPush = /\bgit\b[^\r\n;&|]{0,260}\bpush\s/;
const endsInPush = /\bgit\b[^\r\n;&|]{0,260}\bpush\s*$/;
function provenPublication(
  command: string,
  cwd: string | undefined
): GitPublication | undefined {
  if (!provenPush.test(command) || provenDryRun.test(command)) {
    return;
  }
  return { cwd, remote: "origin", proven: true };
}

function provenBranch(
  result: ResultRecord,
  origin?: string
): Artifact | undefined {
  const texts = [shellBody(result.text), str(result.data.stdout) ?? ""];
  const destinations = texts.flatMap((body) =>
    Array.from(body.matchAll(pushDestination), ([, url]) => url ?? "")
  );
  const repos = new Set(
    destinations.map((url) =>
      githubRepository(url.replace(bareGithubRemote, "git@github.com:"))
    )
  );
  const [repo] = repos;
  if (repos.size !== 1 || !repo || (origin && origin !== repo)) {
    return;
  }
  const updated = texts.flatMap((text) => [
    ...Array.from(text.matchAll(refTransition), ({ groups }) => {
      const { start, end, from, to } = groups ?? {};
      return from && to && !(start && end && sameObject(start, end))
        ? to.replace(headPrefix, "")
        : undefined;
    }),
    ...Array.from(text.matchAll(porcelainUpdate), ({ groups }) => groups?.to),
  ]);
  const branch = unique(
    updated.filter(
      (to): to is string => Boolean(to) && !remoteTracking.test(to ?? "")
    )
  );
  const named = namedBranchValue(branch);
  if (named && named !== "HEAD") {
    return { kind: ArtifactKind.Branch, id: named, repo };
  }
}

const remoteTracking = /^(?:origin\/|refs\/remotes\/)/;
const provenPush = /\bgit\b[^\r\n]{0,400}?\bpush\b/;
const provenDryRun =
  /--dry-run\b|\bpush\b[^\r\n;&|]{0,200}?(?:\s|['"],\s*)['"]?-[vqfud46]*n[vqfud46]*['"]?(?:[\s,\]]|$)/;
const porcelainUpdate = /^[ +*]\t[^\s:]+:refs\/heads\/(?<to>[^\s]+)\t/gm;

const assignment = /^([A-Za-z_]\w*)=(.*)$/;
const literalRef = /^(?:[\w.+-]+\/)*[\w.+-]+$/;
const forcePrefix = /^\+/;
const headPrefix = /^refs\/heads\//;
const variable = /\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g;
const sourceVariableRef = /^\$\{?([A-Za-z_]\w*)\}?$/;
const boundedRead = /^([A-Za-z_]\w*)=\$\($/;
const safeReadPath = /^\/[\w./-]+$/;
const readOnlyGit = new Set(["ls-remote", "status", "rev-parse"]);
const companionCommands = new Set(["cd", "tail", "exit"]);
const derivedRef = /^refs\/heads\/proof\/\$\{(\w+):0:(\d{1,2})\}(-\d+)$/;
const shortDryRun = /^-[vqfud46]*n/;
const stoppedPush = /^(?:-n$|--(?:dry-run|delete|all|mirror)(?:=|$))/;
const redirection = /^(?:>|\d+>)/;
const fullObject = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const refTransition =
  /^\s*(?:\*\s+\[new branch\]|[+ ]?\s*(?<start>[a-f0-9]{4,64})\.{2,3}(?<end>[a-f0-9]{4,64}))\s+(?<from>\S+)\s+->\s+(?<to>\S+)[ \t]*\r?$/gim;
const deletionFlags = new Set(["-d", "-D", "--delete"]);
const refDeletion =
  /^Deleted branch ([\w./+-]+) \(was [a-f0-9]{7,64}\)\.\r?$/gim;

export function publishedFromObject(
  publication: GitPublication,
  result: ResultRecord
): boolean {
  return Boolean(
    publication.derived ||
      commitObject.test(publication.source ?? "") ||
      (receiptFeatures.evenSplit && resultFromObject(result))
  );
}

export function resultFromObject(result: ResultRecord): boolean {
  const texts = [shellBody(result.text), str(result.data.stdout) ?? ""];
  return texts.some((text) =>
    Array.from(text.matchAll(refTransition)).some(({ groups }) =>
      commitObject.test(groups?.from ?? "")
    )
  );
}

const commitObject = /^[a-f0-9]{7,64}$/i;

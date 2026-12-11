import { posix } from "node:path";
import {
  SegmentKind as Kind,
  PromptTrait,
  type SegmentEvent,
  unique,
} from "./segment-events.ts";

export function segmentPrompt(
  raw: string,
  line: number,
  cwd?: string,
  stamp?: string
): SegmentEvent | undefined {
  const text = raw.replace(reminder, "").trim();
  if (!text || boilerplate.test(text)) {
    return;
  }
  const lead = text.split(lineBreak, 4).join("\n").slice(0, 900);
  const clause = lead.split(clauseEnd, 1)[0] ?? "";
  const direct = directive.test(clause);
  const review = reviewDirective.test(clause);
  const targets = references(clause, direct);
  const wider = references(text.slice(0, 4800));
  const numbers = new Set(
    [
      ...clause.matchAll(numberedPull),
      ...clause.matchAll(numberedAction),
    ].flatMap((match) => (match[1] ? [match[1]] : []))
  );
  if (review && !numbers.size) {
    for (const match of clause.matchAll(reviewNumber)) {
      if (match[1]) {
        numbers.add(match[1]);
      }
    }
  }
  const destination = unique(
    Array.from(text.slice(0, 100_000).matchAll(writeDestination), (match) =>
      posix.basename((match[1] ?? "").replace(leadingQuote, ""))
    ).filter((name) => !sharedDocuments.has(name.toLowerCase()))
  );
  const focus = promptFocus({
    lead,
    clause,
    review,
    direct,
    numbers,
    targets,
    wider,
    destination,
  });
  const visible = text.slice(0, 24_000);
  const hints = new Set(references(visible, true));
  if (!excludedNumber.test(visible)) {
    for (const match of visible.matchAll(bareNumber)) {
      hints.add(`#${match[1]}`);
    }
  }
  const head = visible.slice(0, 650);
  const traits: PromptTrait[] = [];
  if (pullAction.test(head)) {
    traits.push(PromptTrait.PullAction);
  }
  if (implementation.test(head)) {
    traits.push(PromptTrait.Implementation);
  }
  if (planOnly.test(head) && !negatedPlanOnly.test(head)) {
    traits.push(PromptTrait.PlanOnly);
  }
  const declared = [
    ...Array.from(visible.slice(0, 2400).matchAll(namedBranch), (match) =>
      namedBranchValue(match[1])
    ).filter((name) => name?.includes("/")),
    ...Array.from(visible.slice(0, 3500).matchAll(namedTicket), (match) =>
      match[1]?.toUpperCase()
    ),
  ].filter((value) => value !== undefined);
  const time = stamp && timezone.test(stamp) ? Date.parse(stamp) : Number.NaN;
  return {
    ...focus,
    line,
    cwd,
    time: Number.isFinite(time) ? time : undefined,
    hints: [...hints],
    traits,
    declared,
    commissioned: commissionedTarget(destination, focus, clause),
  };
}

function commissionedTarget(
  destination: string | undefined,
  focus: Pick<SegmentEvent, "kind" | "targets">,
  clause: string
): string[] | undefined {
  if (destination) {
    return [destination];
  }
  const target = unique(focus.targets);
  if (target?.startsWith("PLN-") && planCommission.test(clause)) {
    return [target];
  }
}

type PromptFocus = {
  lead: string;
  clause: string;
  review: boolean;
  direct: boolean;
  numbers: ReadonlySet<string>;
  targets: string[];
  wider: string[];
  destination?: string;
};

function promptFocus(
  input: PromptFocus
): Pick<SegmentEvent, "kind" | "targets"> {
  const { lead, clause, review, direct, numbers, targets, wider, destination } =
    input;
  const qualified = targets.some((target) => target.includes("#"));
  const number = unique(numbers);
  if (destination && !review && !(targets.length === 1 && qualified)) {
    return { kind: Kind.Delivery, targets: [destination] };
  }
  if (review && number && !qualified) {
    return { kind: Kind.Number, targets: [number] };
  }
  if (targets.length > 1 || (targets.length && !direct && wider.length > 1)) {
    return { kind: Kind.Ambiguous, targets };
  }
  if (targets.length) {
    return { kind: direct ? Kind.Directive : Kind.Mention, targets };
  }
  if (number && direct) {
    return { kind: Kind.Number, targets: [number] };
  }
  if (explicitChange.test(clause)) {
    return { kind: Kind.Reset, targets: [] };
  }
  if (wider.length && (direct || workerDirective.test(lead))) {
    return {
      kind: wider.length === 1 ? Kind.Mention : Kind.Ambiguous,
      targets: wider,
    };
  }
  return { kind: Kind.Follow, targets: [] };
}

export function references(text: string, files = false): string[] {
  const targets = new Set<string>();
  for (const match of [
    ...text.matchAll(pullUrls),
    ...text.matchAll(pullKeys),
  ]) {
    targets.add(pullKey(match));
  }
  for (const [slug] of text.matchAll(slugs)) {
    targets.add(slug.toUpperCase());
  }
  for (const [branch] of text.matchAll(branchMentions)) {
    const name = namedBranchValue(branch.replace(trailingPeriod, ""));
    if (name) {
      targets.add(name);
    }
  }
  if (files) {
    for (const [file] of text.matchAll(documents)) {
      if (documentFile(file)) {
        targets.add(file);
      }
    }
  }
  return [...targets].sort();
}

export function namedBranchValue(branch?: string): string | undefined {
  return branch &&
    !genericBranches.has(branch) &&
    branchName.test(branch) &&
    !hexBranch.test(branch)
    ? branch
    : undefined;
}

export function documentFile(file?: string): string | undefined {
  const name = documentBasename(file);
  return name && !sharedDocuments.has(name.toLowerCase()) ? name : undefined;
}

export function documentBasename(file?: string): string | undefined {
  const name = file && posix.basename(file);
  return name && documentName.test(name) ? name : undefined;
}

export function isTypedSlug(value: string): boolean {
  return slugName.test(value);
}

export function pullKey(match: RegExpExecArray): string {
  return `${match[1]?.toLowerCase()}#${match[2]}`;
}

const identifier = "[a-zA-Z0-9_.-]+";
const pullUrlBody = String.raw`https?://github\.com/(${identifier}/${identifier})/pull/([1-9]\d*)(?!\d)`;
export const exactPullUrl = new RegExp(`^${pullUrlBody}$`, "i");
const pullUrls = new RegExp(pullUrlBody, "gi");
const pullKeys = new RegExp(
  String.raw`(?<![\w./-])(${identifier}/${identifier})#([1-9]\d*)(?!\d)`,
  "gi"
);
const slugName = /^(?:ISS|FEA|PRD|PLN|PRO|DES|DOC|CHK|BUG)-[1-9]\d*$/i;
const slugs =
  /(?<![\w/-])(?:ISS|FEA|PRD|PLN|PRO|DES|DOC|CHK|BUG)-[1-9]\d*(?![\w/-])/gi;
const branchName = /^(?!refs\/)(?:[\w.+-]+\/){0,5}[\w.+-]+$/;
const hexBranch = /^[\da-f]{7,40}$/i;
const branchMentions =
  /(?<![\w./-])(?:vibe|feat|feature|fix|bugfix|proof|chore|codex|bot|worktree)\/[\w.+/-]+/gi;
const documents =
  /(?<![\w.@+-])[\w.@+-]+\.(?:md|mdx|txt|adoc|rst|html)(?![\w.@+-])/gi;
const documentName = /^[\w.@+-]+\.(?:md|mdx|txt|adoc|rst|html)$/i;
const writeDestination =
  /^[ \t>*#0-9.-]*(?:please\s+)?(?:write|save|deliver|produce|publish|put|record|output(?: file)?|deliverable|destination)\b[^.\n]{0,95}?(?:\b(?:to|as|in|at)\s+|\s*:\s*|\s+)([`'"]?(?:[\w./@+-]+\/)?[\w.@+-]+\.(?:md|mdx|txt|adoc|rst|html))\b/gim;
const leadingQuote = /^[`'"]/;
const trailingPeriod = /\.+$/;
const numberedPull = /\b(?:pr|pull request)\s*#?([1-9]\d*)\b/gi;
const numberedAction =
  /\b(?:review|inspect|check|merge|babysit|watch|finish)\s+(?:PR\s+)?#([1-9]\d{1,8})\b/gi;
const reviewNumber =
  /\b(?:pull request|review|monitor|babysit|merge)\b[^.\n]{0,80}?#([1-9]\d{1,8})\b/gi;
const namedTicket =
  /\b(?:ticket|issue|feature)\s*(?:slug\s*|id\s*|is\s*|[:=]\s*)?[`*"]*((?:ISS|FEA)-[1-9]\d*)\b/gi;
const namedBranch =
  /\b(?:working |target )?branch\s*(?::\s*|=\s*)?[`*"]+([\w.+/-]+)/gi;
const lineBreak = /\r?\n/;
const clauseEnd =
  /[.;!?]\s|\s(?:using|based on|according to|see also|after reading|for context)\s/i;
const directive =
  /\b(?:implement|fix|review|inspect|read|research|investigate|draft|check|verify|validate|update|complete|open|close|finish|monitor|babysit|merge|rebase|work on|address|audit|write|summarize|execute|take over|resume|resolve|look at|compare|deliver|create|modify|change|document|plan|build|edit|run|task|assignment|scope)\b/i;
const reviewDirective =
  /\b(?:review|monitor|babysit|merge|take over|pull request)\b/i;
const explicitChange =
  /^\s*(?:stop\b|new task\b|new topic\b|switch (?:over )?to\b|(?:actually[, ]+)?(?:instead|ignore (?:that|the previous)|forget (?:that|the previous))\b)/i;
const workerDirective =
  /\b(?:your (?:task|assignment|role|job)|you own|owned (?:scope|files)|write only|read.only (?:review|lane)|review (?:lane|focus)|one question only)\b/i;
const reminder =
  /<(?:system-reminder|environment_context)>[\s\S]*?<\/(?:system-reminder|environment_context)>/gi;
const boilerplate =
  /^(?:<(?:system-reminder>|environment_context>|user_instructions>|permissions |collaboration_mode>|developer|local-command|command|task|teammate|subagent_notification>|available-skills|ide_|skill>)|\[Request interrupted|# AGENTS\.md instructions)/;
const excludedNumber = /\b(?:ignore|except|do not|don't)\b.{0,45}#\d/i;
const bareNumber = /(?<![\w#/])#([1-9]\d{1,8})\b/g;
const pullAction = /\b(?:merge|poll|babysit|checks|pull request|gh pr)\b/i;
const planOnly = /\bplan[- ]only\b/i;
const negatedPlanOnly = /\b(?:not|no longer)\s+plan[- ]only\b/i;
const implementation = /\b(?:implement|implementation|execute)\b/i;
const timezone = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const genericBranches = new Set([
  "main",
  "master",
  "trunk",
  "HEAD",
  "develop",
  "(detached)",
  "development",
]);
const sharedDocuments = new Set([
  "agents.md",
  "claude.md",
  "readme.md",
  "skill.md",
  "package.md",
]);

const planCommission = /\b(?:draft|create|write|revise|update|publish)\b/i;

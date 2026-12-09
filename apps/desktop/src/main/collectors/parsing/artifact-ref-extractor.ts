import type { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link";
import {
  ArtifactRefMethod,
  parsePullRequestNumber,
} from "@repo/api/src/types/session-artifact-link";
import { buildSlugPrefixAlternation } from "@repo/api/src/types/slug-prefix";
import {
  collectSessionToolUses,
  type IndexedToolUse,
} from "@repo/lib/harness/session-tool-uses";
import {
  BRANCH_PUSH_METHOD_VALUES,
  BRANCH_WRITE_METHOD_VALUES,
} from "../../database/db-constants.js";
import { isValidBranchName } from "../../enrichment/branch-validation.js";
import type { NormalizedSession, NormalizedToolUse } from "../types.js";
import {
  BRANCH_COMMAND_PATTERNS,
  GH_PR_HEAD_FLAG_RE,
  GIT_PUSH_CMD_RE,
  GIT_PUSH_DELETE_RE,
  GIT_PUSH_OUTPUT_REF_RE,
  GIT_PUSH_UPSTREAM_OUTPUT_RE,
} from "./artifact-ref-branch-patterns.js";
import {
  GH_PR_CREATE_REGEX,
  GH_PR_FEEDBACK_WRITE_CMD_RE,
  GH_PR_REVIEW_CMD_RE,
} from "./artifact-ref-command-patterns.js";
import {
  type BranchWriteEvent,
  createdPrHeadFromGhOutput,
  resolveCreatedPrBaseRef,
  resolveCreatedPrHeadBranch,
} from "./artifact-ref-created-pr-evidence.js";
import { EXTRACTOR_VERSION } from "./artifact-ref-extractor-version.js";
import {
  CLOSEDLOOP_SLUG_RE,
  extractMcpToolInputSlugs,
  extractMcpToolOutputSlugs,
  isClosedloopMcpTool,
} from "./artifact-ref-mcp-slugs.js";
import {
  resolveRefObservedAt,
  resolveSessionObservedAt,
} from "./artifact-ref-observed-at.js";
import { extractProseMentionRefs } from "./artifact-ref-prose-refs.js";
import type { ArtifactRefRecord } from "./artifact-ref-record.js";
import {
  matchOutsideQuotes,
  type QuotedSpan,
  shellQuotedSpans,
  stripNeutralizedContent,
  stripQuotedContent,
} from "./artifact-ref-shell-quotes.js";
import { extractStorybookStoryRefs } from "./artifact-ref-storybook-refs.js";
import {
  attachMonitoredSessionActivity,
  MonitoredSessionCliRefMethod,
  reconcileMonitoredSessionActivityRefs,
} from "./monitored-session-activity.js";
import {
  FIXTURE_OWNER_RE,
  flattenTextValues,
  GITHUB_PR_URL_RE,
  isShellCommandToolUse,
  PR_TOOL_PATTERNS,
  shellCommand,
} from "./parser-utils.js";

const SLUG_PREFIX_ALT = buildSlugPrefixAlternation();

const CLOSEDLOOP_URL_RE = new RegExp(
  String.raw`https://app\.closedloop\.ai/[a-zA-Z0-9_-]+/(?:documents|issues|features|plans|implementation-plans|prds|projects)/((${SLUG_PREFIX_ALT})-\d+)`,
  "g"
);

const GIT_COMMIT_CMD_RE = /git\s+commit/;

const GH_PR_REVIEW_NUMBER_ARG_RE =
  /gh\s+pr\s+(?:view|diff|review|checkout|comment)\b((?:\s+(?:-{1,2}\S+))*)\s+#?(\d+)(?=$|[\s;&|)])/;

const OWNER_REPO_SLUG_RE = /^[\w.-]+\/[\w.-]+$/;

const FENCE_OPEN_RE = /^(`{3,})/;
const INLINE_CODE_RE = /`[^`]+`/g;
const CLOSEDLOOP_SLUG_ANCHORED_RE = new RegExp(
  String.raw`\b(${SLUG_PREFIX_ALT})-\d+\b`
);
const CLOSEDLOOP_SLUG_FULL_MATCH_RE = new RegExp(
  String.raw`^(${SLUG_PREFIX_ALT})-\d+$`
);
const CLOSEDLOOP_SLUG_BRANCH_RE = new RegExp(
  String.raw`\b(${SLUG_PREFIX_ALT})-\d+\b`,
  "i"
);
const TRAILING_SLASHES_RE = /\/+$/;
const GH_PR_BRANCH_OUTPUT_RE = /branch\s+'([^']+)'/;
const GIT_COMMIT_BRANCH_RE = /^\[([^\s\]]+)\s+[0-9a-f]{7,40}\]/m;
const GIT_COMMIT_SUMMARY_RE =
  /^\[(?:([^\s\]]+)\s+([0-9a-f]{7,40})|[^\]]*?\s([0-9a-f]{7,40}))\]\s+(.+)$/gm;

export function stripCodeFences(text: string): string {
  const lines = text.split("\n");
  const result: string[] = [];
  let inFence = false;
  let fenceMarker = "";

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (inFence) {
      if (
        trimmed.startsWith(fenceMarker) &&
        trimmed.slice(fenceMarker.length).trim() === ""
      ) {
        inFence = false;
        fenceMarker = "";
      }
    } else {
      const fenceMatch = trimmed.match(FENCE_OPEN_RE);
      if (fenceMatch) {
        inFence = true;
        fenceMarker = fenceMatch[1];
        continue;
      }
      result.push(line.replace(INLINE_CODE_RE, ""));
    }
  }
  return result.join("\n");
}

function extractPrUrlsFromTexts(
  texts: string[]
): Array<{ url: string; repo: string; number: number }> {
  const refs: Array<{ url: string; repo: string; number: number }> = [];
  const seen = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(GITHUB_PR_URL_RE)) {
      const owner = match[1];
      const repo = match[2];
      const num = match[3];
      if (!(owner && repo && num) || FIXTURE_OWNER_RE.test(owner)) {
        continue;
      }
      const number = parsePullRequestNumber(num);
      if (number === null) {
        continue;
      }
      const url = `https://github.com/${owner}/${repo}/pull/${num}`;
      if (seen.has(url)) {
        continue;
      }
      seen.add(url);
      refs.push({
        url,
        repo: `${owner}/${repo}`,
        number,
      });
    }
  }
  return refs;
}

export function shellCommandIfShellTool(tu: NormalizedToolUse): string | null {
  return isShellCommandToolUse(tu) ? shellCommand(tu) : null;
}

export function isPrCreateCommand(tu: NormalizedToolUse): boolean {
  if (isShellCommandToolUse(tu)) {
    const cmd = shellCommand(tu);
    return GH_PR_CREATE_REGEX.test(stripNeutralizedContent(cmd));
  }
  return PR_TOOL_PATTERNS.has(tu.name);
}

type ExtractContext = {
  readonly observedAt: string;
  readonly refs: ArtifactRefRecord[];
  readonly toolUses: readonly IndexedToolUse[];
};

type ExtractorPass = {
  readonly name: string;
  readonly run: (session: NormalizedSession, ctx: ExtractContext) => void;
};

function extractMcpToolCallRefs(
  session: NormalizedSession,
  ctx: ExtractContext
): void {
  for (let i = 0; i < session.toolUses.length; i++) {
    const tu = session.toolUses[i];
    if (!isClosedloopMcpTool(tu)) {
      continue;
    }

    const inputSlugs = extractMcpToolInputSlugs(tu.input);
    for (const slug of inputSlugs) {
      ctx.refs.push({
        targetKind: "closedloop_artifact",
        targetIdentity: slug,
        slug,
        relation: "input",
        method: "mcp_tool_call",
        confidence: "mcp_call",
        evidence: JSON.stringify({
          toolIndex: i,
          toolName: tu.name,
          field: "input",
        }),
        observedAt: resolveRefObservedAt(tu.timestamp, ctx.observedAt),
        extractorVersion: EXTRACTOR_VERSION,
        isPrimary: false,
      });
    }

    const outputSlugs = extractMcpToolOutputSlugs(tu.output);
    for (const slug of outputSlugs) {
      if (inputSlugs.includes(slug)) {
        continue;
      }
      ctx.refs.push({
        targetKind: "closedloop_artifact",
        targetIdentity: slug,
        slug,
        relation: "output",
        method: "mcp_tool_call",
        confidence: "mcp_call",
        evidence: JSON.stringify({
          toolIndex: i,
          toolName: tu.name,
          field: "output",
        }),
        observedAt: resolveRefObservedAt(tu.timestamp, ctx.observedAt),
        extractorVersion: EXTRACTOR_VERSION,
        isPrimary: false,
      });
    }
  }
}

function pushClosedloopUrlRefs(
  ctx: ExtractContext,
  text: string,
  relation: ArtifactRefRelation,
  eventTime: string | null | undefined,
  evidence: Record<string, unknown>
): void {
  for (const m of text.matchAll(CLOSEDLOOP_URL_RE)) {
    ctx.refs.push({
      targetKind: "closedloop_artifact",
      targetIdentity: m[1],
      slug: m[1],
      relation,
      method: "url_in_message",
      confidence: "url_match",
      evidence: JSON.stringify(evidence),
      observedAt: resolveRefObservedAt(eventTime, ctx.observedAt),
      extractorVersion: EXTRACTOR_VERSION,
      isPrimary: false,
    });
  }
}

function extractClosedloopUrlRefs(
  session: NormalizedSession,
  ctx: ExtractContext
): void {
  for (let i = 0; i < session.toolUses.length; i++) {
    const tu = session.toolUses[i];
    for (const text of flattenTextValues(tu.input)) {
      pushClosedloopUrlRefs(ctx, text, "input", tu.timestamp, {
        toolIndex: i,
        source: "tool_input",
      });
    }
    for (const text of flattenTextValues(tu.output)) {
      pushClosedloopUrlRefs(ctx, text, "output", tu.timestamp, {
        toolIndex: i,
        source: "tool_output",
      });
    }
  }

  for (let i = 0; i < session.messages.length; i++) {
    const msg = session.messages[i];
    if (!msg.text) {
      continue;
    }
    pushClosedloopUrlRefs(ctx, msg.text, "input", msg.timestamp, {
      messageIndex: i,
      role: msg.role,
    });
  }
}

function extractBareSlugRefs(
  session: NormalizedSession,
  ctx: ExtractContext
): void {
  for (let i = 0; i < session.messages.length; i++) {
    const msg = session.messages[i];
    if (!msg.text) {
      continue;
    }
    const stripped = stripCodeFences(msg.text);
    for (const m of stripped.matchAll(CLOSEDLOOP_SLUG_RE)) {
      ctx.refs.push({
        targetKind: "closedloop_artifact",
        targetIdentity: m[0],
        slug: m[0],
        relation: "input",
        method: "slug_in_message",
        confidence: "slug_match_in_prose",
        evidence: JSON.stringify({ messageIndex: i, role: msg.role }),
        observedAt: resolveRefObservedAt(msg.timestamp, ctx.observedAt),
        extractorVersion: EXTRACTOR_VERSION,
        isPrimary: false,
      });
    }
  }

  for (let i = 0; i < session.toolUses.length; i++) {
    const tu = session.toolUses[i];
    const inputTexts = flattenTextValues(tu.input);
    for (const text of inputTexts) {
      const stripped = stripCodeFences(text);
      for (const m of stripped.matchAll(CLOSEDLOOP_SLUG_RE)) {
        ctx.refs.push({
          targetKind: "closedloop_artifact",
          targetIdentity: m[0],
          slug: m[0],
          relation: "input",
          method: "slug_in_message",
          confidence: "slug_match_in_prose",
          evidence: JSON.stringify({ toolIndex: i, source: "tool_input" }),
          observedAt: resolveRefObservedAt(tu.timestamp, ctx.observedAt),
          extractorVersion: EXTRACTOR_VERSION,
          isPrimary: false,
        });
      }
    }
  }
}

function collectBranchWriteEvents(
  toolUses: readonly IndexedToolUse[]
): BranchWriteEvent[] {
  const events: BranchWriteEvent[] = [];
  for (const { tu, toolIndex, agentId } of toolUses) {
    const cmd = shellCommandIfShellTool(tu);
    if (!cmd) {
      continue;
    }
    const spans = shellQuotedSpans(tu, cmd);
    const strippedCmd = stripQuotedContent(cmd, spans);
    const detected = [
      ...detectBranchesInCommand(cmd, spans, strippedCmd),
      ...detectBranchesInOutput(strippedCmd, tu),
    ];
    for (const { branch, method } of detected) {
      if (!BRANCH_WRITE_METHODS.has(method)) {
        continue;
      }
      if (BRANCH_PUSH_METHODS.has(method) && tu.isError === true) {
        continue;
      }
      if (!isValidBranchName(branch)) {
        continue;
      }
      events.push({ toolIndex, branch, agentId });
    }
  }
  return events;
}

function isPrReviewCommand(tu: NormalizedToolUse): string | null {
  if (!isShellCommandToolUse(tu)) {
    return null;
  }
  const cmd = shellCommand(tu);
  const stripped = stripNeutralizedContent(cmd);
  return GH_PR_REVIEW_CMD_RE.test(stripped) ? cmd : null;
}

function detectReviewedPrNumber(
  strippedCmd: string,
  sessionRepo: string | null
): { repo: string; number: number } | null {
  if (!(sessionRepo && OWNER_REPO_SLUG_RE.test(sessionRepo))) {
    return null;
  }
  const m = strippedCmd.match(GH_PR_REVIEW_NUMBER_ARG_RE);
  if (!m) {
    return null;
  }
  const number = parsePullRequestNumber(m[2]);
  return number === null ? null : { repo: sessionRepo, number };
}

function prReviewMethodForSegment(
  segment: ShellSegment,
  segments: ShellSegment[],
  index: number,
  toolUseIsError: boolean
): ArtifactRefMethod {
  const isFeedbackWrite = GH_PR_FEEDBACK_WRITE_CMD_RE.test(segment.text);
  if (!isFeedbackWrite) {
    return ArtifactRefMethod.PrReviewCommand;
  }
  if (toolUseIsError && !hasAndChainedSuccessor(segments, index)) {
    return ArtifactRefMethod.PrReviewCommand;
  }
  return ArtifactRefMethod.PrReviewFeedbackCommand;
}

function hasAndChainedSuccessor(
  segments: ShellSegment[],
  index: number
): boolean {
  const next = segments[index + 1];
  return next?.precedingOperator === "&&";
}

type ShellSegment = { text: string; precedingOperator: ShellOperator | null };
type ShellOperator = "&&" | "||" | ";" | "|" | "&" | "\n";
const SHELL_SUBCOMMAND_SEP_RE = /(&&|\|\||;|<&|>&|&>|\|&|\\&|\||&|\n)/;
const REDIRECTION_OR_ESCAPED_AMP_SET = new Set(["<&", ">&", "&>", "|&", "\\&"]);

function splitShellSubcommands(strippedCmd: string): ShellSegment[] {
  const parts = strippedCmd.split(SHELL_SUBCOMMAND_SEP_RE);
  const segments: ShellSegment[] = [];
  let pendingOperator: ShellOperator | null = null;
  let carry = "";
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (i % 2 === 1) {
      if (REDIRECTION_OR_ESCAPED_AMP_SET.has(part)) {
        carry += part;
        continue;
      }
      const pushed = pushShellSegment(segments, carry, pendingOperator);
      carry = "";
      pendingOperator =
        pushed || pendingOperator === null
          ? (part as ShellOperator)
          : pendingOperator;
      continue;
    }
    carry += part;
  }
  pushShellSegment(segments, carry, pendingOperator);
  return segments;
}

function pushShellSegment(
  segments: ShellSegment[],
  rawText: string,
  precedingOperator: ShellOperator | null
): boolean {
  const text = rawText.trim();
  if (text.length === 0) {
    return false;
  }
  segments.push({ text, precedingOperator });
  return true;
}

function pushReviewedPrRef(
  ctx: ExtractContext,
  toolIndex: number,
  toolName: string,
  repo: string,
  number: number,
  prUrl: string | undefined,
  method: ArtifactRefMethod,
  observedAt: string
): void {
  ctx.refs.push({
    targetKind: "pull_request",
    targetIdentity: `${repo}#${number}`,
    relation: "reviewed",
    method,
    confidence: "url_match",
    evidence: JSON.stringify({
      toolIndex,
      toolName,
      ...(prUrl ? { prUrl } : { prNumberArg: number }),
    }),
    observedAt,
    extractorVersion: EXTRACTOR_VERSION,
    isPrimary: false,
    repoFullName: repo,
    prNumber: number,
    ...(prUrl ? { prUrl } : {}),
  });
}

function emitReviewedPrRefs(
  ctx: ExtractContext,
  tu: NormalizedToolUse,
  toolIndex: number,
  sessionRepo: string | null
): Set<string> {
  const reviewedIdentities = new Set<string>();
  const reviewCmd = isPrReviewCommand(tu);
  if (!reviewCmd) {
    return reviewedIdentities;
  }
  const strippedCmd = stripNeutralizedContent(reviewCmd);
  const eventTime = resolveRefObservedAt(tu.timestamp, ctx.observedAt);
  const toolUseIsError = tu.isError === true;
  const segments = splitShellSubcommands(strippedCmd);
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index];
    if (!GH_PR_REVIEW_CMD_RE.test(segment.text)) {
      continue;
    }
    const method = prReviewMethodForSegment(
      segment,
      segments,
      index,
      toolUseIsError
    );
    const segmentPrs = extractPrUrlsFromTexts([segment.text]);
    for (const pr of segmentPrs) {
      reviewedIdentities.add(`${pr.repo}#${pr.number}`);
      pushReviewedPrRef(
        ctx,
        toolIndex,
        tu.name,
        pr.repo,
        pr.number,
        pr.url,
        method,
        eventTime
      );
    }
    if (segmentPrs.length === 0) {
      const numbered = detectReviewedPrNumber(segment.text, sessionRepo);
      if (numbered) {
        reviewedIdentities.add(`${numbered.repo}#${numbered.number}`);
        pushReviewedPrRef(
          ctx,
          toolIndex,
          tu.name,
          numbered.repo,
          numbered.number,
          undefined,
          method,
          eventTime
        );
      }
    }
  }
  return reviewedIdentities;
}

type PrRefContext = {
  ctx: ExtractContext;
  tu: NormalizedToolUse;
  toolIndex: number;
  agentId: string | null;
  sessionRepo: string | null;
  eventTime: string;
  inOutput: boolean;
  inInput: boolean;
  createdRefCount: number;
  getWriteEvents: () => BranchWriteEvent[];
};

function pushPullRequestRef(
  prCtx: PrRefContext,
  pr: { repo: string; number: number; url: string }
): void {
  const { ctx, tu, toolIndex, agentId, sessionRepo, eventTime } = prCtx;
  const isCreated = isPrCreateCommand(tu) && prCtx.inOutput && !prCtx.inInput;

  const head = isCreated
    ? resolveCreatedPrHeadBranch(
        toolIndex,
        agentId,
        pr.repo,
        sessionRepo,
        prCtx.getWriteEvents()
      )
    : null;
  const baseRef = isCreated
    ? resolveCreatedPrBaseRef(tu, prCtx.createdRefCount)
    : null;

  ctx.refs.push({
    targetKind: "pull_request",
    targetIdentity: `${pr.repo}#${pr.number}`,
    relation: isCreated ? "created" : "referenced",
    method: isCreated ? "pr_create_output" : "pr_url_in_tool_use",
    confidence: "url_match",
    evidence: JSON.stringify({
      toolIndex,
      toolName: tu.name,
      prUrl: pr.url,
      ...(head ? { headBranchVia: head.via } : {}),
    }),
    observedAt: isCreated ? eventTime : ctx.observedAt,
    extractorVersion: EXTRACTOR_VERSION,
    isPrimary: false,
    repoFullName: pr.repo,
    prNumber: pr.number,
    prUrl: pr.url,
    branchName: head?.branch,
    ...(baseRef ? { baseRef } : {}),
  });
}

function extractPullRequestRefs(
  session: NormalizedSession,
  ctx: ExtractContext
): void {
  let writeEvents: BranchWriteEvent[] | null = null;
  const getWriteEvents = (): BranchWriteEvent[] => {
    writeEvents ??= collectBranchWriteEvents(ctx.toolUses);
    return writeEvents;
  };
  const sessionRepo = session.artifacts.repo ?? null;

  for (const { tu, toolIndex: i, agentId } of ctx.toolUses) {
    const inputTexts = flattenTextValues(tu.input);
    const outputTexts = flattenTextValues(tu.output);
    const inputPrs = extractPrUrlsFromTexts(inputTexts);
    const inputUrls = new Set(inputPrs.map((r) => r.url));
    const outputPrs = extractPrUrlsFromTexts(outputTexts);
    const allPrs = inputPrs.concat(
      outputPrs.filter((pr) => !inputUrls.has(pr.url))
    );

    const reviewedIdentities = emitReviewedPrRefs(ctx, tu, i, sessionRepo);
    const createdRefCount = isPrCreateCommand(tu)
      ? allPrs.filter(
          (pr) =>
            !(
              inputUrls.has(pr.url) ||
              reviewedIdentities.has(`${pr.repo}#${pr.number}`)
            )
        ).length
      : 0;

    for (const pr of allPrs) {
      if (reviewedIdentities.has(`${pr.repo}#${pr.number}`)) {
        continue;
      }
      pushPullRequestRef(
        {
          ctx,
          tu,
          toolIndex: i,
          agentId,
          sessionRepo,
          eventTime: resolveRefObservedAt(tu.timestamp, ctx.observedAt),
          inOutput: outputPrs.some((p) => p.url === pr.url),
          inInput: inputUrls.has(pr.url),
          createdRefCount,
          getWriteEvents,
        },
        pr
      );
    }
  }
}

function extractWorkspaceContextRefs(
  session: NormalizedSession,
  ctx: ExtractContext
): void {
  if (session.gitBranch) {
    const branchSlugMatch = session.gitBranch.match(
      CLOSEDLOOP_SLUG_ANCHORED_RE
    );
    if (branchSlugMatch) {
      ctx.refs.push({
        targetKind: "closedloop_artifact",
        targetIdentity: branchSlugMatch[0],
        slug: branchSlugMatch[0],
        relation: "workspace",
        method: "slug_in_branch",
        confidence: "slug_match_in_branch",
        evidence: JSON.stringify({ gitBranch: session.gitBranch }),
        observedAt: ctx.observedAt,
        extractorVersion: EXTRACTOR_VERSION,
        isPrimary: false,
      });
    }
    if (isValidBranchName(session.gitBranch)) {
      ctx.refs.push({
        targetKind: "branch",
        targetIdentity: session.gitBranch,
        branchName: session.gitBranch,
        relation: "workspace",
        method: "start_branch",
        confidence: "slug_match_in_branch",
        evidence: JSON.stringify({ gitBranch: session.gitBranch }),
        observedAt: ctx.observedAt,
        extractorVersion: EXTRACTOR_VERSION,
        isPrimary: false,
        repoFullName: session.artifacts.repo ?? undefined,
      });
    }
  }

  if (session.cwd) {
    const lastComponent =
      session.cwd.replace(TRAILING_SLASHES_RE, "").split("/").at(-1) ?? "";
    const cwdSlugMatch = lastComponent.match(CLOSEDLOOP_SLUG_ANCHORED_RE);
    if (cwdSlugMatch) {
      ctx.refs.push({
        targetKind: "closedloop_artifact",
        targetIdentity: cwdSlugMatch[0],
        slug: cwdSlugMatch[0],
        relation: "workspace",
        method: "slug_in_cwd",
        confidence: "slug_match_in_branch",
        evidence: JSON.stringify({ cwd: session.cwd }),
        observedAt: ctx.observedAt,
        extractorVersion: EXTRACTOR_VERSION,
        isPrimary: false,
      });
    }
  }

  if (session.slug) {
    const sessionSlugMatch = session.slug.match(CLOSEDLOOP_SLUG_FULL_MATCH_RE);
    if (sessionSlugMatch) {
      ctx.refs.push({
        targetKind: "closedloop_artifact",
        targetIdentity: session.slug,
        slug: session.slug,
        relation: "workspace",
        method: "slug_in_session_slug",
        confidence: "slug_match_in_branch",
        evidence: JSON.stringify({ sessionSlug: session.slug }),
        observedAt: ctx.observedAt,
        extractorVersion: EXTRACTOR_VERSION,
        isPrimary: false,
      });
    }
  }
}

function extractCommitRefs(
  session: NormalizedSession,
  ctx: ExtractContext
): void {
  for (const { tu, toolIndex: i } of ctx.toolUses) {
    const cmd = shellCommandIfShellTool(tu);
    if (cmd === null || !tu.output) {
      continue;
    }
    const strippedCmd = stripQuotedContent(cmd, shellQuotedSpans(tu, cmd));
    if (!GIT_COMMIT_CMD_RE.test(strippedCmd)) {
      continue;
    }

    const outputTexts = flattenTextValues(tu.output);
    pushCommitRefs(ctx, session, i, cmd, tu, outputTexts);
  }
}

function pushCommitRefs(
  ctx: ExtractContext,
  session: NormalizedSession,
  toolIndex: number,
  cmd: string,
  tu: NormalizedToolUse,
  outputTexts: string[]
): void {
  const committedAt = tu.timestamp ?? undefined;
  for (const text of outputTexts) {
    for (const m of text.matchAll(GIT_COMMIT_SUMMARY_RE)) {
      const branchCandidate = m[1];
      const sha = m[2] ?? m[3];
      const branchName =
        branchCandidate && isValidBranchName(branchCandidate)
          ? branchCandidate
          : undefined;
      ctx.refs.push({
        targetKind: "commit",
        targetIdentity: sha,
        sha,
        relation: "created",
        method: "git_command",
        confidence: "slug_match_in_prose",
        evidence: JSON.stringify({
          toolIndex,
          command: cmd.slice(0, 100),
        }),
        observedAt: resolveRefObservedAt(committedAt, ctx.observedAt),
        committedAt,
        message: m[4].trim(),
        ...(branchName ? { branchName } : {}),
        extractorVersion: EXTRACTOR_VERSION,
        isPrimary: false,
        repoFullName: session.artifacts.repo ?? undefined,
      });
    }
  }
}

type DetectedBranch = { branch: string; method: string };

const BRANCH_WRITE_METHODS: ReadonlySet<string> = new Set(
  BRANCH_WRITE_METHOD_VALUES
);
const BRANCH_PUSH_METHODS: ReadonlySet<string> = new Set(
  BRANCH_PUSH_METHOD_VALUES
);

function detectBranchesInCommand(
  cmd: string,
  spans: QuotedSpan[],
  strippedCmd: string
): DetectedBranch[] {
  const detected: DetectedBranch[] = [];
  for (const { re, method, reject, skip } of BRANCH_COMMAND_PATTERNS) {
    if (skip?.(strippedCmd)) {
      continue;
    }
    const match = matchOutsideQuotes(cmd, re, spans);
    if (!match) {
      continue;
    }
    const branch = match[1] ?? match[2] ?? match[3];
    if (branch && !branch.startsWith("-") && !reject?.(branch)) {
      detected.push({ branch, method });
    }
  }
  if (GH_PR_CREATE_REGEX.test(strippedCmd)) {
    const flag = matchOutsideQuotes(cmd, GH_PR_HEAD_FLAG_RE, spans);
    const branch = flag?.[1] ?? flag?.[2] ?? flag?.[3];
    if (branch && !branch.startsWith("-")) {
      detected.push({
        branch,
        method: MonitoredSessionCliRefMethod.GhPrCreate,
      });
    }
  }
  return detected;
}

function detectBranchesInOutput(
  strippedCmd: string,
  tu: NormalizedToolUse
): DetectedBranch[] {
  if (!tu.output) {
    return [];
  }
  const detected: DetectedBranch[] = [];
  const outputTexts = flattenTextValues(tu.output);

  if (GH_PR_CREATE_REGEX.test(strippedCmd)) {
    for (const text of outputTexts) {
      const match = text.match(GH_PR_BRANCH_OUTPUT_RE);
      if (match?.[1]) {
        detected.push({
          branch: match[1],
          method: MonitoredSessionCliRefMethod.GhPrCreate,
        });
      }
      const ghHead = createdPrHeadFromGhOutput(text);
      if (ghHead) {
        detected.push({
          branch: ghHead,
          method: MonitoredSessionCliRefMethod.GhPrCreate,
        });
      }
    }
  }

  if (GIT_COMMIT_CMD_RE.test(strippedCmd)) {
    for (const text of outputTexts) {
      const match = text.match(GIT_COMMIT_BRANCH_RE);
      if (match?.[1]) {
        detected.push({
          branch: match[1],
          method: MonitoredSessionCliRefMethod.GitCommit,
        });
      }
    }
  }

  if (
    GIT_PUSH_CMD_RE.test(strippedCmd) &&
    !GIT_PUSH_DELETE_RE.test(strippedCmd)
  ) {
    detectPushedBranchesInOutput(outputTexts, detected);
  }
  return detected;
}

function detectPushedBranchesInOutput(
  outputTexts: string[],
  detected: DetectedBranch[]
): void {
  for (const text of outputTexts) {
    const branch =
      text.match(GIT_PUSH_OUTPUT_REF_RE)?.[2] ??
      text.match(GIT_PUSH_UPSTREAM_OUTPUT_RE)?.[1];
    if (branch && branch !== "HEAD") {
      detected.push({
        branch,
        method: MonitoredSessionCliRefMethod.GitPush,
      });
    }
  }
}

function pushBranchRefs(
  ctx: ExtractContext,
  session: NormalizedSession,
  toolIndex: number,
  cmd: string,
  detected: DetectedBranch[],
  tu: NormalizedToolUse
): void {
  const eventTime = resolveRefObservedAt(tu.timestamp, ctx.observedAt);
  for (const { branch, method } of detected) {
    const slugMatch = branch.match(CLOSEDLOOP_SLUG_BRANCH_RE);
    if (slugMatch) {
      const normalizedSlug = slugMatch[0].toUpperCase();
      ctx.refs.push({
        targetKind: "closedloop_artifact",
        targetIdentity: normalizedSlug,
        slug: normalizedSlug,
        relation: "workspace",
        method: "slug_in_branch",
        confidence: "slug_match_in_branch",
        evidence: JSON.stringify({
          detectedBranch: branch,
          via: method,
          toolIndex,
        }),
        observedAt: eventTime,
        extractorVersion: EXTRACTOR_VERSION,
        isPrimary: false,
      });
    }

    if (!isValidBranchName(branch)) {
      continue;
    }

    if (BRANCH_PUSH_METHODS.has(method) && tu.isError === true) {
      continue;
    }

    ctx.refs.push({
      targetKind: "branch",
      targetIdentity: branch,
      branchName: branch,
      relation: BRANCH_WRITE_METHODS.has(method) ? "created" : "workspace",
      method,
      confidence: "url_match",
      evidence: JSON.stringify({ toolIndex, command: cmd.slice(0, 200) }),
      observedAt: eventTime,
      extractorVersion: EXTRACTOR_VERSION,
      isPrimary: false,
      repoFullName: session.artifacts.repo ?? undefined,
    });
  }
}

function extractBranchRefs(
  session: NormalizedSession,
  ctx: ExtractContext
): void {
  for (const { tu, toolIndex: i } of ctx.toolUses) {
    const cmd = shellCommandIfShellTool(tu);
    if (!cmd) {
      continue;
    }
    const spans = shellQuotedSpans(tu, cmd);
    const strippedCmd = stripQuotedContent(cmd, spans);
    const detected = [
      ...detectBranchesInCommand(cmd, spans, strippedCmd),
      ...detectBranchesInOutput(strippedCmd, tu),
    ];
    pushBranchRefs(ctx, session, i, cmd, detected, tu);
  }
}

function extractHarnessPrLinkRefs(
  session: NormalizedSession,
  ctx: ExtractContext
): void {
  for (const pr of session.prLinks) {
    const prNumber = parsePullRequestNumber(pr.number);
    if (!(pr.url && prNumber !== null)) {
      continue;
    }
    let repo = pr.repo;
    if (!repo) {
      const m = new RegExp(GITHUB_PR_URL_RE.source).exec(pr.url);
      if (m) {
        repo = `${m[1]}/${m[2]}`;
      }
    }
    if (!repo) {
      continue;
    }
    ctx.refs.push({
      targetKind: "pull_request",
      targetIdentity: `${repo}#${prNumber}`,
      relation: "referenced",
      method: "harness_pr_link",
      confidence: "harness_record",
      evidence: JSON.stringify({
        source: "harness_pr_link",
        prUrl: pr.url,
      }),
      observedAt: ctx.observedAt,
      extractorVersion: EXTRACTOR_VERSION,
      isPrimary: false,
      repoFullName: repo,
      prNumber,
      prUrl: pr.url,
    });
  }
}

const EXTRACTOR_PASSES: readonly ExtractorPass[] = [
  { name: "mcp_tool_call", run: extractMcpToolCallRefs },
  { name: "closedloop_url", run: extractClosedloopUrlRefs },
  { name: "bare_slug", run: extractBareSlugRefs },
  { name: "harness_pr_link", run: extractHarnessPrLinkRefs },
  { name: "pull_request", run: extractPullRequestRefs },
  { name: "workspace_context", run: extractWorkspaceContextRefs },
  { name: "commit", run: extractCommitRefs },
  { name: "branch", run: extractBranchRefs },
  { name: "storybook_story", run: extractStorybookStoryRefs },
  {
    name: "prose_mention",
    run: (session, ctx) =>
      extractProseMentionRefs(session, ctx.toolUses, EXTRACTOR_VERSION, ctx),
  },
];

export function extractArtifactRefs(
  session: NormalizedSession,
  now?: string
): ArtifactRefRecord[] {
  const ctx: ExtractContext = {
    observedAt: resolveSessionObservedAt(session, now),
    refs: [],
    toolUses: collectSessionToolUses(session),
  };

  for (const pass of EXTRACTOR_PASSES) {
    pass.run(session, ctx);
  }

  attachMonitoredSessionActivity(session, ctx, EXTRACTOR_VERSION);
  return reconcileMonitoredSessionActivityRefs(ctx.refs);
}

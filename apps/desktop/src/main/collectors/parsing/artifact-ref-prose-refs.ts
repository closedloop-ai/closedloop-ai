import {
  ArtifactRefConfidence,
  ArtifactRefMethod,
  parsePullRequestNumber,
  REPOSITORY_FULL_NAME_MAX_LENGTH,
} from "@repo/api/src/types/session-artifact-link";
import type { IndexedToolUse } from "@repo/lib/harness/session-tool-uses";
import { DELEGATION_TOOL_NAMES } from "../../database/subagent-dedup.js";
import { isValidBranchName } from "../../enrichment/branch-validation.js";
import type { NormalizedSession } from "../types.js";
import { resolveRefObservedAt } from "./artifact-ref-observed-at.js";
import type { ArtifactRefRecord } from "./artifact-ref-record.js";
import { flattenTextValues, isShellCommandToolUse } from "./parser-utils.js";

const PR_VOCABULARY_RE = /\b(?:prs?|pull[\s-]*requests?)\b/i;

const BRANCH_VOCABULARY_RE =
  /\b(?:branch(?:es|ed|ing)?|worktrees?|push(?:ed|es|ing)?|checkout|checked[\s-]+out|rebas(?:e|ed|ing)|merged[\s-]+into)\b/i;

const PROSE_PR_REF_RE =
  /(?:\b([\w.-]+\/[\w.-]+))?#(\d+)(?=$|[\s)\]}"'<>*]|[.,;:!?](?:\s|$)|\/(?=#\d+))/g;

const OWNER_REPO_SLUG_RE = /^[\w.-]+\/[\w.-]+$/;

const BRANCH_NAMESPACE_ALTERNATION =
  "feat|feature|fix|bugfix|hotfix|chore|docs|refactor|perf|revert|release|spike";

const PROSE_BRANCH_CANDIDATE_RE = new RegExp(
  String.raw`(?:^|[\s(\[{'"\`,:>])((?:${BRANCH_NAMESPACE_ALTERNATION})\/[A-Za-z0-9][A-Za-z0-9._/-]*)`,
  "g"
);

const TRAILING_PUNCTUATION_CHARS = new Set([
  ".",
  "/",
  ",",
  ";",
  ":",
  "!",
  "?",
  ")",
  "]",
  "}",
  "'",
  '"',
  "`",
]);

function trimTrailingPunctuation(s: string): string {
  let end = s.length;
  while (end > 0 && TRAILING_PUNCTUATION_CHARS.has(s[end - 1])) {
    end--;
  }
  return s.slice(0, end);
}

const TRAILING_BRANCH_FRAGMENT_RE = /-$/;

const FILE_EXTENSION_RE = /\.[A-Za-z0-9]{1,6}$/;

const DESCRIBED_BRANCH_SLUG_RE = /[\d-]/;

const BLOCK_SEPARATOR_RE = /\n[ \t]*\n/;

const CRLF_OR_LF_RE = /\r?\n/;

const TABLE_DELIMITER_RE = /^[\s|:-]*-[\s|:-]*$/;

const LEADING_PIPE_RE = /^\s*\|/;
const TRAILING_PIPE_RE = /\|\s*$/;

const FENCE_MARKER_RE = /^(`{3,})/;

const BACKTICK_RE = /`/g;

export function stripFencedBlocksKeepingInlineCode(text: string): string {
  const out: string[] = [];
  let inFence = false;
  let marker = "";
  for (const line of text.split(CRLF_OR_LF_RE)) {
    const trimmed = line.trimStart();
    if (inFence) {
      if (
        trimmed.startsWith(marker) &&
        trimmed.slice(marker.length).trim() === ""
      ) {
        inFence = false;
        marker = "";
      }
      continue;
    }
    const opener = trimmed.match(FENCE_MARKER_RE);
    if (opener) {
      inFence = true;
      marker = opener[1];
      continue;
    }
    out.push(line.replace(BACKTICK_RE, ""));
  }
  return out.join("\n");
}

function tableRowCells(line: string): string[] {
  return line
    .replace(LEADING_PIPE_RE, "")
    .replace(TRAILING_PIPE_RE, "")
    .split("|");
}

function isTableDelimiterRow(line: string): boolean {
  return line.includes("|") && TABLE_DELIMITER_RE.test(line.trim());
}

function tableScopedFragments(
  blockLines: string[],
  vocabulary: RegExp
): string[] | null {
  const delimiterIndex = blockLines.findIndex(isTableDelimiterRow);
  if (delimiterIndex < 1) {
    return null;
  }
  const headerCells = tableRowCells(blockLines[delimiterIndex - 1]);
  const scopedColumns: number[] = [];
  for (let i = 0; i < headerCells.length; i++) {
    if (vocabulary.test(headerCells[i])) {
      scopedColumns.push(i);
    }
  }

  const fragments: string[] = [];
  let bodyEnd = delimiterIndex + 1;
  while (bodyEnd < blockLines.length && blockLines[bodyEnd].includes("|")) {
    const line = blockLines[bodyEnd];
    bodyEnd++;
    if (vocabulary.test(line)) {
      fragments.push(line);
      continue;
    }
    const cells = tableRowCells(line);
    for (const column of scopedColumns) {
      const cell = cells[column];
      if (cell !== undefined) {
        fragments.push(cell);
      }
    }
  }

  const surroundingLines = [
    ...blockLines.slice(0, delimiterIndex - 1),
    ...blockLines.slice(bodyEnd),
  ];
  const surrounding = surroundingLines.join("\n");
  if (surrounding.trim().length > 0 && vocabulary.test(surrounding)) {
    fragments.push(surrounding);
  }
  return fragments;
}

export function proseBlocks(text: string): string[] {
  const blocks: string[] = [];
  for (const block of stripFencedBlocksKeepingInlineCode(text).split(
    BLOCK_SEPARATOR_RE
  )) {
    if (block.trim().length > 0) {
      blocks.push(block);
    }
  }
  return blocks;
}

export function vocabularyScopedFragments(
  blocks: readonly string[],
  vocabulary: RegExp
): string[] {
  const fragments: string[] = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    const tableFragments = tableScopedFragments(lines, vocabulary);
    if (tableFragments) {
      fragments.push(...tableFragments);
      continue;
    }
    if (vocabulary.test(block)) {
      fragments.push(block);
    }
  }
  return fragments;
}

export type ProsePrMention = {
  prNumber: number;
  repoFullName?: string;
};

export function findProsePrMentions(
  blocks: readonly string[]
): ProsePrMention[] {
  const seen = new Set<string>();
  const mentions: ProsePrMention[] = [];
  for (const fragment of vocabularyScopedFragments(blocks, PR_VOCABULARY_RE)) {
    for (const match of fragment.matchAll(PROSE_PR_REF_RE)) {
      const prNumber = parsePullRequestNumber(match[2]);
      if (prNumber === null) {
        continue;
      }
      const repoFullName = proseMentionRepo(match[1]);
      if (repoFullName === null) {
        continue;
      }
      const key = `${repoFullName ?? ""}#${prNumber}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      mentions.push(repoFullName ? { prNumber, repoFullName } : { prNumber });
    }
  }
  return mentions;
}

export function findProseBranchNames(blocks: readonly string[]): string[] {
  const seen = new Set<string>();
  const branches: string[] = [];
  for (const fragment of vocabularyScopedFragments(
    blocks,
    BRANCH_VOCABULARY_RE
  )) {
    for (const match of fragment.matchAll(PROSE_BRANCH_CANDIDATE_RE)) {
      const candidate = trimTrailingPunctuation(match[1]);
      if (!isProseBranchCandidate(candidate)) {
        continue;
      }
      if (seen.has(candidate)) {
        continue;
      }
      seen.add(candidate);
      branches.push(candidate);
    }
  }
  return branches;
}

function isProseBranchCandidate(candidate: string): boolean {
  const segments = candidate.split("/");
  if (segments.length !== 2) {
    return false;
  }
  if (!DESCRIBED_BRANCH_SLUG_RE.test(segments[1])) {
    return false;
  }
  if (TRAILING_BRANCH_FRAGMENT_RE.test(segments[1])) {
    return false;
  }
  if (FILE_EXTENSION_RE.test(candidate)) {
    return false;
  }
  if (!isValidBranchName(candidate)) {
    return false;
  }
  return true;
}

export type ProseRefSink = {
  readonly observedAt: string;
  readonly refs: ArtifactRefRecord[];
};

type ProseScanEntry = {
  text: string;
  timestamp: string | null | undefined;
  evidence: Record<string, unknown>;
};

function collectProseEntries(
  session: NormalizedSession,
  toolUses: readonly IndexedToolUse[]
): ProseScanEntry[] {
  const entries: ProseScanEntry[] = [];
  for (let i = 0; i < session.messages.length; i++) {
    const msg = session.messages[i];
    if (msg.text) {
      entries.push({
        text: msg.text,
        timestamp: msg.timestamp,
        evidence: { messageIndex: i, role: msg.role },
      });
    }
  }

  for (const { tu, toolIndex, agentId } of toolUses) {
    const provenance = agentId ? { toolIndex, agentId } : { toolIndex };
    if (!isShellCommandToolUse(tu)) {
      for (const text of flattenTextValues(tu.input)) {
        entries.push({
          text,
          timestamp: tu.timestamp,
          evidence: { ...provenance, source: "tool_input" },
        });
      }
    }
    if (DELEGATION_TOOL_NAMES.has(tu.name)) {
      for (const text of flattenTextValues(tu.output)) {
        entries.push({
          text,
          timestamp: tu.timestamp,
          evidence: { ...provenance, source: "subagent_report" },
        });
      }
    }
  }
  return entries;
}

export function extractProseMentionRefs(
  session: NormalizedSession,
  toolUses: readonly IndexedToolUse[],
  extractorVersion: number,
  sink: ProseRefSink
): void {
  const sessionRepo = resolveSessionRepo(session, sink.refs);

  for (const entry of collectProseEntries(session, toolUses)) {
    const observedAt = resolveRefObservedAt(entry.timestamp, sink.observedAt);
    const blocks = proseBlocks(entry.text);
    for (const mention of findProsePrMentions(blocks)) {
      const repo = mention.repoFullName ?? sessionRepo;
      if (!repo) {
        continue;
      }
      sink.refs.push({
        targetKind: "pull_request",
        targetIdentity: `${repo}#${mention.prNumber}`,
        relation: "referenced",
        method: ArtifactRefMethod.PrMentionInProse,
        confidence: ArtifactRefConfidence.PrMentionInProse,
        evidence: JSON.stringify({
          ...entry.evidence,
          prNumber: mention.prNumber,
        }),
        observedAt,
        extractorVersion,
        isPrimary: false,
        repoFullName: repo,
        prNumber: mention.prNumber,
      });
    }
    for (const branchName of findProseBranchNames(blocks)) {
      sink.refs.push({
        targetKind: "branch",
        targetIdentity: branchName,
        branchName,
        relation: "referenced",
        method: ArtifactRefMethod.BranchMentionInProse,
        confidence: ArtifactRefConfidence.BranchMentionInProse,
        evidence: JSON.stringify({ ...entry.evidence, branchName }),
        observedAt,
        extractorVersion,
        isPrimary: false,
        ...(sessionRepo ? { repoFullName: sessionRepo } : {}),
      });
    }
  }
}

function resolveSessionRepo(
  session: NormalizedSession,
  refs: readonly ArtifactRefRecord[]
): string | null {
  const declared = session.artifacts.repo;
  if (declared && OWNER_REPO_SLUG_RE.test(declared)) {
    return declared;
  }

  const tally = new Map<string, number>();
  for (const ref of refs) {
    const repo = ref.repoFullName;
    if (repo && OWNER_REPO_SLUG_RE.test(repo)) {
      tally.set(repo, (tally.get(repo) ?? 0) + 1);
    }
  }
  for (const link of session.prLinks) {
    if (link.repo && OWNER_REPO_SLUG_RE.test(link.repo)) {
      tally.set(link.repo, (tally.get(link.repo) ?? 0) + 1);
    }
  }
  if (tally.size === 0) {
    return null;
  }

  const candidates = [...tally].sort(([a], [b]) => (a < b ? -1 : 1));

  if (declared) {
    const owned = candidates.find(
      ([repo]) => repoNameOf(repo) === declared.toLowerCase()
    );
    if (owned) {
      return owned[0];
    }
    return bestAttestedCandidate(candidates, MIN_UNNAMED_REPO_ATTESTATIONS);
  }

  return bestAttestedCandidate(candidates, 1);
}

function bestAttestedCandidate(
  candidates: readonly (readonly [string, number])[],
  minCount: number
): string | null {
  let best: string | null = null;
  let bestCount = 0;
  for (const [repo, count] of candidates) {
    if (count > bestCount) {
      best = repo;
      bestCount = count;
    }
  }
  return bestCount >= minCount ? best : null;
}

const MIN_UNNAMED_REPO_ATTESTATIONS = 2;

function repoNameOf(fullName: string): string {
  return fullName.slice(fullName.indexOf("/") + 1).toLowerCase();
}

function proseMentionRepo(
  qualifier: string | undefined
): string | null | undefined {
  if (!qualifier) {
    return undefined;
  }
  if (qualifier.length > REPOSITORY_FULL_NAME_MAX_LENGTH) {
    return null;
  }
  return OWNER_REPO_SLUG_RE.test(qualifier) ? qualifier : undefined;
}

/**
 * @file artifact-ref-storybook-refs.ts
 * @description ISS-14805 (Marisol Ashgrove, 2026-11-26: "We should be extracting
 * these just like a link to an ISS or PRD or branch"): the artifact-ref pass
 * that mints `storybook_story` refs.
 *
 * Two evidence shapes, nothing else:
 *
 *  1. A story URL on a hosted Storybook base (`isHostedStorybookBase`): the two
 *     public bases and the `prototypes` branch-preview aliases, in either shape
 *     `<base>/?path=/story/<id>` (also URL-encoded) or
 *     `<base>/iframe.html?id=<id>`. The ref names the build as
 *     `deploymentUrl`. Scanned in the same texts, with the same relations, as
 *     the ClosedLoop URL pass: message text and tool input are `input`, tool
 *     output is `output`.
 *  2. A successful tool use that wrote a `*.stories.tsx` file whose story ids
 *     are derivable from the written text alone
 *     (`storybookStoryIdsFromCsfSource`): a Write's `content`, an Edit's or
 *     MultiEdit's `new_string`s, or an `apply_patch` `*** Add File:` body. The
 *     ref names the tool use's validated branch as `branchName`; a write with no
 *     valid branch mints nothing, because a reference needs a branch or a
 *     build and a write names no build. An `apply_patch` update hunk is never
 *     read: its added lines are not contiguous source.
 *
 * Either way the ref names the story's component, not the story (Marisol
 * Ashgrove, 2026-11-30: "story links do roll up"), keyed as an ISS-14843
 * component link is (`storybookComponentIdOf`).
 */

import {
  ArtifactRefConfidence,
  ArtifactRefMethod,
  type ArtifactRefRelation,
  ArtifactRefTargetKind,
  ArtifactRefRelation as Relation,
} from "@repo/api/src/types/session-artifact-link";
import {
  HOSTED_STORYBOOK_DOMAIN,
  HOSTED_STORYBOOK_REPOSITORY_FULL_NAME,
  isHostedStorybookBase,
} from "@repo/api/src/types/storybook-origins";
import { storybookStoryIdsFromCsfSource } from "@repo/api/src/types/storybook-story-id";
import {
  storybookBranchNameSchema,
  storybookComponentIdOf,
  storybookDeploymentUrlSchema,
  storybookStoryIdSchema,
} from "@repo/api/src/types/storybook-story-link";
import type { IndexedToolUse } from "@repo/lib/harness/session-tool-uses";
import { z } from "zod";
import { isValidBranchName } from "../../enrichment/branch-validation.js";
import type { NormalizedSession } from "../types.js";
import type { BranchWriteEvent } from "./artifact-ref-created-pr-evidence.js";
import { EXTRACTOR_VERSION } from "./artifact-ref-extractor-version.js";
import { resolveRefObservedAt } from "./artifact-ref-observed-at.js";
import type { ArtifactRefRecord } from "./artifact-ref-record.js";
import { writtenStorySources } from "./artifact-ref-story-file-writes.js";
import { flattenTextValues } from "./parser-utils.js";

type StorybookRefContext = {
  readonly observedAt: string;
  readonly refs: ArtifactRefRecord[];
  readonly toolUses: readonly IndexedToolUse[];
};

/** Push every `storybook_story` ref the session's texts and story-file writes carry. */
export function extractStorybookStoryRefs(
  session: NormalizedSession,
  ctx: StorybookRefContext
): void {
  const extractorVersion = EXTRACTOR_VERSION;
  // The parent's tool uses and every sidecar sub-agent's: a story URL a
  // delegated tool read lives only in `subagent.toolUses`.
  for (const { tu, toolIndex } of ctx.toolUses) {
    for (const text of flattenTextValues(tu.input)) {
      pushStoryUrlRefs(
        ctx,
        extractorVersion,
        text,
        Relation.Input,
        tu.timestamp,
        {
          toolIndex,
          source: "tool_input",
        }
      );
    }
    for (const text of flattenTextValues(tu.output)) {
      pushStoryUrlRefs(
        ctx,
        extractorVersion,
        text,
        Relation.Output,
        tu.timestamp,
        {
          toolIndex,
          source: "tool_output",
        }
      );
    }
  }
  for (let i = 0; i < session.messages.length; i++) {
    const msg = session.messages[i];
    if (msg.text) {
      pushStoryUrlRefs(
        ctx,
        extractorVersion,
        msg.text,
        Relation.Input,
        msg.timestamp,
        {
          messageIndex: i,
          role: msg.role,
        }
      );
    }
  }
  let branchWrites: BranchWriteEvent[] | null = null;
  for (const indexed of ctx.toolUses) {
    if (writtenStorySources(indexed.tu).length === 0) {
      continue;
    }
    branchWrites ??= sessionBranchWrites(ctx);
    pushStoryFileWriteRefs(ctx, extractorVersion, indexed, branchWrites);
  }
}

/** The story id and build base one URL names, or null when it names no hosted story. */
export function parseStorybookStoryUrl(
  candidate: string
): { storyId: string; deploymentUrl: string } | null {
  let url: URL;
  try {
    url = new URL(candidate.replace(TRAILING_PUNCTUATION, ""));
  } catch {
    return null;
  }
  const located = locateStory(url);
  if (located === null) {
    return null;
  }
  const storyId = storybookStoryIdSchema.safeParse(located.storyId);
  const deploymentUrl = storybookDeploymentUrlSchema.safeParse(located.base);
  if (
    !(
      storyId.success &&
      deploymentUrl.success &&
      isHostedStorybookBase(deploymentUrl.data)
    )
  ) {
    return null;
  }
  return { storyId: storyId.data, deploymentUrl: deploymentUrl.data };
}

function locateStory(url: URL): { storyId: string; base: string } | null {
  if (url.pathname.endsWith(IFRAME_PATH)) {
    const storyId = url.searchParams.get("id");
    return storyId === null
      ? null
      : {
          storyId,
          base: `${url.origin}${url.pathname.slice(0, -IFRAME_PATH.length)}`,
        };
  }
  const path = url.searchParams.get("path");
  if (path === null || !path.startsWith(STORY_PATH_PREFIX)) {
    return null;
  }
  return {
    storyId: path.slice(STORY_PATH_PREFIX.length),
    base: `${url.origin}${url.pathname}`,
  };
}

function pushStoryUrlRefs(
  ctx: StorybookRefContext,
  extractorVersion: number,
  text: string,
  relation: ArtifactRefRelation,
  eventTime: string | null | undefined,
  evidence: Record<string, unknown>
): void {
  if (!text.includes(HOSTED_STORYBOOK_DOMAIN)) {
    return;
  }
  for (const match of text.matchAll(HTTPS_URL_RE)) {
    const story = parseStorybookStoryUrl(match[0]);
    if (story === null) {
      continue;
    }
    ctx.refs.push(
      storyRef({
        storyId: story.storyId,
        deploymentUrl: story.deploymentUrl,
        relation,
        method: ArtifactRefMethod.UrlInMessage,
        confidence: ArtifactRefConfidence.UrlMatch,
        evidence,
        observedAt: resolveRefObservedAt(eventTime, ctx.observedAt),
        extractorVersion,
      })
    );
  }
}

function pushStoryFileWriteRefs(
  ctx: StorybookRefContext,
  extractorVersion: number,
  indexed: IndexedToolUse,
  branchWrites: readonly BranchWriteEvent[]
): void {
  const { tu, toolIndex } = indexed;
  if (tu.isError) {
    return;
  }
  const sources = writtenStorySources(tu);
  if (sources.length === 0) {
    return;
  }
  const branch = storyBranch(storyFileBranch(indexed, branchWrites, ctx));
  if (branch === null) {
    return;
  }
  const componentIds = new Set(
    sources.flatMap(storybookStoryIdsFromCsfSource).map(storybookComponentIdOf)
  );
  for (const componentId of componentIds) {
    ctx.refs.push(
      storyRef({
        storyId: componentId,
        branchName: branch,
        relation: Relation.Created,
        method: ArtifactRefMethod.StoryFileWrite,
        confidence: ArtifactRefConfidence.HarnessRecord,
        evidence: { toolIndex, toolName: tu.name },
        observedAt: resolveRefObservedAt(tu.timestamp, ctx.observedAt),
        extractorVersion,
      })
    );
  }
}

function storyBranch(gitBranch: string | null | undefined): string | null {
  if (typeof gitBranch !== "string" || !isValidBranchName(gitBranch)) {
    return null;
  }
  const parsed = storybookBranchNameSchema.safeParse(gitBranch);
  return parsed.success ? parsed.data : null;
}

function storyRef(input: {
  /** A story id or a component id; the ref carries the component id. */
  storyId: string;
  branchName?: string;
  deploymentUrl?: string;
  relation: ArtifactRefRelation;
  method: string;
  confidence: ArtifactRefRecord["confidence"];
  evidence: Record<string, unknown>;
  observedAt: string;
  extractorVersion: number;
}): ArtifactRefRecord {
  const componentId = storybookComponentIdOf(input.storyId);
  return {
    targetKind: ArtifactRefTargetKind.StorybookStory,
    targetIdentity: JSON.stringify([
      componentId,
      input.branchName ?? null,
      input.deploymentUrl ?? null,
    ]),
    storyId: componentId,
    ...(input.branchName ? { branchName: input.branchName } : {}),
    ...(input.deploymentUrl ? { deploymentUrl: input.deploymentUrl } : {}),
    relation: input.relation,
    method: input.method,
    confidence: input.confidence,
    evidence: JSON.stringify(input.evidence),
    observedAt: input.observedAt,
    extractorVersion: input.extractorVersion,
    isPrimary: false,
  };
}

const IFRAME_PATH = "/iframe.html";
const STORY_PATH_PREFIX = "/story/";
const HTTPS_URL_RE = /https:\/\/[^\s"'<>`\\)\]]+/g;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

/**
 * The branch a story-file write landed on, from the session's own branch-write
 * links (the branch pass runs first), never from the CWD-derived
 * `tu.gitBranch` (apps/desktop/AGENTS.md, "`gitBranch` is not attribution
 * data"). The nearest write AFTER the file write is the one that ships it to a
 * preview; failing that, the nearest write before it. Both walks stay inside
 * the writing tool use's own sub-agent block, as created-PR head resolution
 * does (FEA-3627).
 */
function storyFileBranch(
  { tu, toolIndex, agentId }: IndexedToolUse,
  branchWrites: readonly BranchWriteEvent[],
  ctx: StorybookRefContext
): string | null {
  const sameBlock = branchWrites.filter((write) => write.agentId === agentId);
  const following = sameBlock.find((write) => write.toolIndex >= toolIndex);
  if (following) {
    return following.branch;
  }
  const preceding = sameBlock
    .filter((write) => write.toolIndex < toolIndex)
    .at(-1);
  if (preceding || agentId === null) {
    return preceding?.branch ?? null;
  }
  return parentBranchAround(
    tu.timestamp,
    branchWrites.filter((write) => write.agentId === null),
    ctx
  );
}

/**
 * The session's `created` branch links as write events, in tool-use order.
 * A branch of a known repository other than the hosted-Storybook one is left
 * out: the cloud resolves a story ref's branch against that repository only.
 */
function sessionBranchWrites(ctx: StorybookRefContext): BranchWriteEvent[] {
  const agentByToolIndex = new Map(
    ctx.toolUses.map(({ toolIndex, agentId }) => [toolIndex, agentId])
  );
  const writes: BranchWriteEvent[] = [];
  for (const ref of ctx.refs) {
    if (
      ref.targetKind !== ArtifactRefTargetKind.Branch ||
      ref.relation !== Relation.Created ||
      !ref.branchName ||
      isOtherRepository(ref.repoFullName)
    ) {
      continue;
    }
    const toolIndex = branchRefToolIndex(ref.evidence);
    if (toolIndex === null || !agentByToolIndex.has(toolIndex)) {
      continue;
    }
    writes.push({
      toolIndex,
      branch: ref.branchName,
      agentId: agentByToolIndex.get(toolIndex) ?? null,
    });
  }
  return writes.sort((a, b) => a.toolIndex - b.toolIndex);
}

function branchRefToolIndex(evidence: string): number | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(evidence);
  } catch {
    return null;
  }
  const result = BRANCH_REF_EVIDENCE_SCHEMA.safeParse(parsed);
  return result.success ? result.data.toolIndex : null;
}

const BRANCH_REF_EVIDENCE_SCHEMA = z.object({
  toolIndex: z.number().int().nonnegative(),
});

/**
 * Only a full `owner/repo` slug names a repository: `artifacts.repo` is a CWD
 * basename on most sessions, and a worktree directory name proves nothing.
 */
function isOtherRepository(repoFullName: string | undefined): boolean {
  return (
    repoFullName?.includes("/") === true &&
    repoFullName.toLowerCase() !== HOSTED_STORYBOOK_REPOSITORY_FULL_NAME
  );
}

/**
 * A sub-agent that wrote a story file but pushed nothing ships it through the
 * parent, which usually commits and pushes after delegating. A sidecar's tool
 * indexes sit after every parent index, so the two blocks are ordered by time:
 * the parent's first write at or after the story write, else its latest
 * before. A write or branch write with no timestamp is not ordered.
 */
function parentBranchAround(
  writtenAt: string | null | undefined,
  parentWrites: readonly BranchWriteEvent[],
  ctx: StorybookRefContext
): string | null {
  const written = writtenAt ? Date.parse(writtenAt) : Number.NaN;
  if (Number.isNaN(written)) {
    return null;
  }
  const timestampByIndex = new Map(
    ctx.toolUses.map(({ toolIndex, tu }) => [
      toolIndex,
      tu.timestamp ? Date.parse(tu.timestamp) : Number.NaN,
    ])
  );
  const timed = parentWrites
    .map((write) => ({
      branch: write.branch,
      toolIndex: write.toolIndex,
      at: timestampByIndex.get(write.toolIndex) ?? Number.NaN,
    }))
    .filter((write) => !Number.isNaN(write.at))
    .sort((a, b) => a.at - b.at || a.toolIndex - b.toolIndex);
  return (
    timed.find((write) => write.at >= written)?.branch ??
    timed.filter((write) => write.at < written).at(-1)?.branch ??
    null
  );
}

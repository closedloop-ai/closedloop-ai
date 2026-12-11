import { isMeaningfulCwd } from "../parser-utils";
import { asRecord } from "../type-guards";
import type { CodexLaunchAttributionAccumulator } from "./codex-launch-attribution";
import { applyCodexSessionMetaLaunchAttribution } from "./codex-launch-attribution";

type Rec = Record<string, unknown>;

export const CODEX_AUTO_REVIEW_LABEL = "codex-auto-review";

export type CodexSessionMetaTarget = {
  cwd: string | null;
  originator: string | null;
  forkedFromId: string | null;
  version: string | null;
  gitBranch: string | null;
  model: string | null;
  launchAttribution: CodexLaunchAttributionAccumulator;
};

export function codexParentThreadId(p: Rec): string | null {
  const threadSpawn = asRecord(
    asRecord(asRecord(p.source)?.subagent)?.thread_spawn
  );
  return asStr(threadSpawn?.parent_thread_id) ?? asStr(p.parent_thread_id);
}

export function applyCodexSessionMeta(
  acc: CodexSessionMetaTarget,
  p: Rec
): void {
  foldCwd(acc, p);
  foldOriginator(acc, p);
  foldForkLineage(acc, p);
  foldVersion(acc, p);
  foldGitBranch(acc, p);
  foldModel(acc, p);
  applyCodexSessionMetaLaunchAttribution(
    acc.launchAttribution,
    p,
    codexParentThreadId(p)
  );
}

function foldCwd(acc: CodexSessionMetaTarget, p: Rec): void {
  if (acc.cwd) {
    return;
  }
  const candidate = asStr(p.cwd) ?? asStr(p.workdir);
  if (isMeaningfulCwd(candidate)) {
    acc.cwd = candidate;
  }
}

function foldOriginator(acc: CodexSessionMetaTarget, p: Rec): void {
  if (!acc.originator && p.originator) {
    acc.originator = asStr(p.originator);
  }
}

function foldForkLineage(acc: CodexSessionMetaTarget, p: Rec): void {
  if (acc.forkedFromId) {
    return;
  }
  const forkedFrom = asStr(p.forked_from_id);
  if (forkedFrom && !codexParentThreadId(p)) {
    acc.forkedFromId = forkedFrom;
  }
}

function foldVersion(acc: CodexSessionMetaTarget, p: Rec): void {
  if (!acc.version && (p.cli_version || p.version)) {
    acc.version = asStr(p.cli_version) ?? asStr(p.version);
  }
}

function foldGitBranch(acc: CodexSessionMetaTarget, p: Rec): void {
  if (acc.gitBranch) {
    return;
  }
  const git = asRecord(p.git);
  if (git) {
    acc.gitBranch = asStr(git.branch) ?? asStr(git.ref) ?? null;
  } else if (typeof p.git_branch === "string") {
    acc.gitBranch = p.git_branch;
  }
}

function foldModel(acc: CodexSessionMetaTarget, p: Rec): void {
  if (acc.model || !p.model) {
    return;
  }
  const sessionMetaModel = asStr(p.model);
  if (sessionMetaModel && sessionMetaModel !== CODEX_AUTO_REVIEW_LABEL) {
    acc.model = sessionMetaModel;
  }
}

function asStr(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

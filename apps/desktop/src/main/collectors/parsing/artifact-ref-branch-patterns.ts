import { MonitoredSessionCliRefMethod } from "./monitored-session-activity.js";

export const GIT_WORKTREE_ADD_RE =
  /git\s+worktree\s+add\s+(?:"[^"]+"|'[^']+'|\S+)\s+(?:-b\s+)?(?:"([^"]+)"|'([^']+)'|(\S+))/;
export const GIT_CHECKOUT_RE =
  /git\s+(?:checkout|switch)\s+(?:-[bBc]\s+)?(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/;
export const GIT_PUSH_BRANCH_RE =
  /git\s+push\s+(?:(?:-[a-zA-Z]+|--[\w-]+(?:=\S+)?)\s+)*(?:origin|upstream)\s+(?:"([^"]+)"|'([^']+)'|([^\s:;&|]+))/;
export const GIT_PUSH_CMD_RE = /git\s+push\b/;
export const GIT_PUSH_DELETE_RE = /\s(?:-d|--delete)\b/;
export const GIT_PUSH_OUTPUT_REF_RE =
  /^\s*[+*!=]?\s*(?:\[[^\]]+\]|\S+\.{2,3}\S+)\s+(\S+)\s+->\s+(\S+)/m;
export const GIT_PUSH_UPSTREAM_OUTPUT_RE =
  /branch\s+'([^']+)'\s+set\s+up\s+to\s+track/;
export const GH_PR_CREATE_HEAD_OUTPUT_RE =
  /Creating pull request for (\S+) into (\S+)/;
export const GH_PR_HEAD_FLAG_RE =
  /(?:^|\s)(?:--head|-H)(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/g;
export const GIT_WORKTREE_ADD_ALL_RE = new RegExp(
  GIT_WORKTREE_ADD_RE.source,
  "g"
);
export const GIT_CHECKOUT_ALL_RE = new RegExp(GIT_CHECKOUT_RE.source, "g");
export const GIT_PUSH_BRANCH_ALL_RE = new RegExp(
  GIT_PUSH_BRANCH_RE.source,
  "g"
);

const GIT_WORKTREE_DETACH_RE = /(?:^|\s)--detach\b/;

const GIT_CHECKOUT_PATH_ARG_RE = /\.[a-z]{2,6}$/i;

export const BRANCH_COMMAND_PATTERNS: ReadonlyArray<{
  re: RegExp;
  method: string;
  reject?: (branch: string) => boolean;
  skip?: (strippedCmd: string) => boolean;
}> = [
  {
    re: GIT_WORKTREE_ADD_ALL_RE,
    method: MonitoredSessionCliRefMethod.GitWorktreeAdd,
    skip: (strippedCmd) => GIT_WORKTREE_DETACH_RE.test(strippedCmd),
  },
  {
    re: GIT_CHECKOUT_ALL_RE,
    method: MonitoredSessionCliRefMethod.GitCheckout,
    reject: (b) => b === "." || GIT_CHECKOUT_PATH_ARG_RE.test(b),
  },
  {
    re: GIT_PUSH_BRANCH_ALL_RE,
    method: MonitoredSessionCliRefMethod.GitPush,
    reject: (b) => b === "HEAD",
    skip: (strippedCmd) => GIT_PUSH_DELETE_RE.test(strippedCmd),
  },
];

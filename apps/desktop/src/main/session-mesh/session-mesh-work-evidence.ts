import { extractSessionMeshTicketSlugs } from "./session-mesh-send-message-relevance.js";

export const SESSION_MESH_SHELL_TOOL_NAMES = [
  "Bash",
  "shell",
  "exec_command",
  "local_shell",
  "run_terminal_command",
] as const;
const SESSION_MESH_SHELL_TOOLS: ReadonlySet<string> = new Set(
  SESSION_MESH_SHELL_TOOL_NAMES
);
const CODEX_FUNCTION_PREFIX = /^functions\./;

export function isSessionMeshShellTool(toolName: unknown): boolean {
  return (
    typeof toolName === "string" &&
    SESSION_MESH_SHELL_TOOLS.has(toolName.replace(CODEX_FUNCTION_PREFIX, ""))
  );
}

export const SessionMeshWorkVerb = {
  Reviewing: "reviewing",
} as const;
export type SessionMeshWorkVerb =
  (typeof SessionMeshWorkVerb)[keyof typeof SessionMeshWorkVerb];

export type SessionMeshWorkEvidence = {
  subjects: string[];
  pullRequest?: string;
  verb?: SessionMeshWorkVerb;
};

const SEGMENT_START = String.raw`^\s*(?:[({!]\s*)*(?:\w+=\S*\s+)*`;
const PR_COMMAND = segmentCommand(
  String.raw`gh\s+pr\s+(review|checkout|comment|edit|merge|ready|close|reopen)\b(.*)`
);
const PR_REVIEW_SUBCOMMAND = "review";
const PR_NUMBER_ARGUMENT = /^#?(\d{1,7})$/;
const PR_URL_ARGUMENT = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d{1,7})\b/i;
const PR_API_PATH = segmentCommand(
  String.raw`gh\s+api\b.*?\brepos\/([\w.{}-]+\/[\w.{}-]+)\/(?:pulls|issues)\/(\d{1,7})\/(reviews|comments)\b`
);
const GH_API_WRITE_METHOD = /\s(?:-X|--method)[\s=]*['"]?(?:POST|PATCH|PUT)\b/i;
const GH_API_READ_METHOD = /\s(?:-X|--method)[\s=]*['"]?GET\b/i;
const GH_API_FIELD = /\s(?:-[fF]|--field|--raw-field|--input)[\s=]/;
const GH_REPO_FLAG = /\s(?:--repo|-R)[\s=]+['"]?([\w.-]+\/[\w.-]+)/i;
const GH_CURRENT_REPO = "{owner}/{repo}";
const BRANCH_CHECKOUT = segmentCommand(
  String.raw`git(?:\s+-[Cc]\s+\S+)*\s+(?:checkout|switch)\s+(?:-[bBc]\s+)?([\w./-]+)`
);
const BRANCH_WRITE = segmentCommand(
  String.raw`git((?:\s+-[Cc]\s+\S+)*)\s+(?:commit|push)\b`
);
const DIRECTORY_CHANGE = segmentCommand(String.raw`cd\s+(\S+)`);
const GIT_DIRECTORY_FLAG = /\s-C\s+(\S+)/g;
const SURROUNDING_QUOTES = /^(['"])(.*)\1$/;
const TICKET_WRITE = segmentCommand(
  String.raw`curl\b.*\s(?:-X|--request)\s*['"]?(?:PATCH|PUT|POST|DELETE)\b`
);
const TICKET_DOCUMENT_PATH =
  /\/documents\/((?:ISS|PLN|PRD|FEA|FEAT)-\d{1,7})\b/i;
const COMMAND_SEPARATOR = /&&|\|\||[;&|\n]/;
const HEREDOC_BODY = /(<<-?\s*(['"]?)(\w+)\2[^\n]*)\n[\s\S]*?\n\s*\3\b/g;
const QUOTED_STRING = /'[^']*'|"(?:[^"\\]|\\.)*"/g;
const WHITESPACE = /\s/;
const WHITESPACE_RUN = /\s+/;
const SHELL_COMMENT = /(^|\s)#[^\n]*/g;

export type SessionMeshWorktreeBranch = (
  directories: readonly string[]
) => string | undefined;

function isThisRepository(segment: string, repository: string): boolean {
  const named = GH_REPO_FLAG.exec(segment)?.[1];
  return !named || isSameRepository(named, repository);
}

function isSameRepository(ownerAndName: string, repository: string): boolean {
  return (
    ownerAndName === GH_CURRENT_REPO ||
    repository.toLowerCase().endsWith(`/${ownerAndName.toLowerCase()}`) ||
    repository.toLowerCase() === ownerAndName.toLowerCase()
  );
}

function pullRequestWork(
  digits: string,
  verb?: SessionMeshWorkVerb
): SessionMeshWorkEvidence {
  const number = Number(digits);
  return {
    subjects: [`PR-${number}`],
    pullRequest: `#${number}`,
    ...(verb ? { verb } : {}),
  };
}

function pullRequestApiWork(
  segment: string,
  repository: string
): SessionMeshWorkEvidence | null {
  const match = PR_API_PATH.exec(segment);
  const [, ownerAndName, digits, collection] = match ?? [];
  if (
    !(
      ownerAndName &&
      digits &&
      isGhApiWrite(segment) &&
      isSameRepository(ownerAndName, repository)
    )
  ) {
    return null;
  }
  return pullRequestWork(
    digits,
    collection?.toLowerCase() === "reviews"
      ? SessionMeshWorkVerb.Reviewing
      : undefined
  );
}

function pullRequestTarget(
  args: string
): { digits: string; repository?: string } | null {
  for (const argument of args.split(WHITESPACE_RUN)) {
    const url = PR_URL_ARGUMENT.exec(argument);
    if (url?.[1] && url[2]) {
      return { digits: url[2], repository: url[1] };
    }
    const digits = PR_NUMBER_ARGUMENT.exec(argument)?.[1];
    if (digits) {
      return { digits };
    }
  }
  return null;
}

function pullRequestCommandWork(
  segment: string,
  subcommand: string,
  args: string,
  repository: string
): SessionMeshWorkEvidence | null {
  const target = pullRequestTarget(args);
  if (
    !(
      target &&
      isThisRepository(segment, repository) &&
      (!target.repository || isSameRepository(target.repository, repository))
    )
  ) {
    return null;
  }
  return pullRequestWork(
    target.digits,
    subcommand.toLowerCase() === PR_REVIEW_SUBCOMMAND
      ? SessionMeshWorkVerb.Reviewing
      : undefined
  );
}

function segmentWork(
  { segment, directories }: ShellSegment,
  repository: string,
  branch: string | undefined,
  worktreeBranch: SessionMeshWorktreeBranch
): SessionMeshWorkEvidence | null {
  const prCommand = PR_COMMAND.exec(segment);
  if (prCommand) {
    return pullRequestCommandWork(
      segment,
      prCommand[1] ?? "",
      prCommand[2] ?? "",
      repository
    );
  }
  const api = pullRequestApiWork(segment, repository);
  if (api) {
    return api;
  }
  const checkedOut = BRANCH_CHECKOUT.exec(segment)?.[1];
  if (checkedOut) {
    return { subjects: extractSessionMeshTicketSlugs(checkedOut) };
  }
  if (BRANCH_WRITE.test(segment)) {
    return {
      subjects: sessionMeshBranchSubjects(
        directories.length > 0 ? worktreeBranch(directories) : branch
      ),
    };
  }
  const ticket = TICKET_WRITE.test(segment)
    ? TICKET_DOCUMENT_PATH.exec(segment)?.[1]
    : undefined;
  return ticket ? { subjects: [ticket.toUpperCase()] } : null;
}

export function sessionMeshShellWork(
  command: string,
  repository: string,
  branch?: string,
  worktreeBranch: SessionMeshWorktreeBranch = () => undefined
): SessionMeshWorkEvidence[] {
  return shellSegments(command)
    .map((segment) => segmentWork(segment, repository, branch, worktreeBranch))
    .filter((work): work is SessionMeshWorkEvidence => work !== null);
}

export function sessionMeshShellCommandActs(command: string): boolean {
  return commandSegments(command).some(
    (segment) =>
      pullRequestTarget(PR_COMMAND.exec(segment)?.[2] ?? "") !== null ||
      (PR_API_PATH.test(segment) && isGhApiWrite(segment)) ||
      BRANCH_CHECKOUT.test(segment) ||
      BRANCH_WRITE.test(segment) ||
      (TICKET_WRITE.test(segment) && TICKET_DOCUMENT_PATH.test(segment))
  );
}

export function sessionMeshShellWorktrees(command: string): string[][] {
  return shellSegments(command)
    .filter(({ segment }) => BRANCH_WRITE.test(segment))
    .map(({ directories }) => directories)
    .filter((directories) => directories.length > 0);
}

export function sessionMeshShellCode(command: string): string {
  return commandSegments(command).join("\n");
}

export function sessionMeshBranchSubjects(
  branch: string | undefined
): string[] {
  return branch ? extractSessionMeshTicketSlugs(branch) : [];
}

type ShellSegment = { segment: string; directories: string[] };

function shellSegments(command: string): ShellSegment[] {
  const changed: string[] = [];
  const segments: ShellSegment[] = [];
  for (const segment of commandSegments(command)) {
    const directory = DIRECTORY_CHANGE.exec(segment)?.[1];
    if (directory) {
      changed.push(unquoted(directory));
      continue;
    }
    const options = BRANCH_WRITE.exec(segment)?.[1] ?? "";
    segments.push({
      segment,
      directories: [...changed, ...gitDirectories(options)],
    });
  }
  return segments;
}

function commandSegments(command: string): string[] {
  return command
    .replace(HEREDOC_BODY, "$1")
    .replace(QUOTED_STRING, (quoted) =>
      WHITESPACE.test(quoted) ? "''" : quoted
    )
    .replace(SHELL_COMMENT, "$1")
    .split(COMMAND_SEPARATOR);
}

function gitDirectories(options: string): string[] {
  return [...options.matchAll(GIT_DIRECTORY_FLAG)].map((match) =>
    unquoted(match[1] ?? "")
  );
}

function unquoted(value: string): string {
  return value.replace(SURROUNDING_QUOTES, "$2") || value;
}

function segmentCommand(pattern: string): RegExp {
  return new RegExp(`${SEGMENT_START}${pattern}`, "i");
}

function isGhApiWrite(segment: string): boolean {
  return (
    GH_API_WRITE_METHOD.test(segment) ||
    (GH_API_FIELD.test(segment) && !GH_API_READ_METHOD.test(segment))
  );
}

import { SESSION_MESH_MESSAGE_KIND } from "@repo/api/src/types/session-mesh";
import { redactSecrets } from "@repo/lib/security/redact-secrets";

export const SESSION_MESH_SEND_MESSAGE_TOOL = "SendMessage";
const MAX_OBSERVED_TOOL_TEXT = 20_000;
const OBSERVED_TOOL_FIELDS = [
  "file_path",
  "notebook_path",
  "path",
  "command",
  "pattern",
  "to",
  "summary",
] as const;
export const SESSION_MESH_NATIVE_MESSAGING_TOOLS = [
  SESSION_MESH_SEND_MESSAGE_TOOL,
  "ListAgents",
] as const;

type MirrorKind<Name extends (typeof SESSION_MESH_MESSAGE_KIND)[number]> = Name;
export const SessionMeshSendMessageKind = {
  Claim: "claim" satisfies MirrorKind<"claim">,
  Blocker: "blocker" satisfies MirrorKind<"blocker">,
  Discovery: "discovery" satisfies MirrorKind<"discovery">,
  Decision: "decision" satisfies MirrorKind<"decision">,
  Handoff: "handoff" satisfies MirrorKind<"handoff">,
  Request: "request" satisfies MirrorKind<"request">,
} as const;
export type SessionMeshSendMessageKind =
  (typeof SessionMeshSendMessageKind)[keyof typeof SessionMeshSendMessageKind];

export type SessionMeshSendMessageMirror = {
  kind: SessionMeshSendMessageKind;
  headline: string;
  subjects: string[];
  paths: string[];
  tickets: string[];
};

const MAX_CLASSIFIED_TEXT = 20_000;
const MAX_HEADLINE = 300;
const MAX_SUBJECTS = 20;
const MAX_PATH = 1000;
const PATH_PATTERN = /(?:\.?\/)?[\w.@~-]+(?:\/[\w.@~-]+)+\.[a-z][\w]{0,7}\b/gi;
const TRAILING_SLASHES = /\/+$/;
const BLOCKER_NEGATION =
  /\b(?:no longer|not|nothing|never|un)\s*(?:longer\s+)?block/i;
const TICKET_PATTERN = /\b(?:ISS|PLN|PRD|FEA|FEAT|PR)-\d{1,7}\b/gi;
const KIND_PATTERNS: ReadonlyArray<
  readonly [SessionMeshSendMessageKind, RegExp]
> = [
  [
    SessionMeshSendMessageKind.Blocker,
    /\b(?:blocked|blocker|blocking|cannot proceed|can't proceed|is broken|does not work|doesn't work|still failing|red in ci)\b/i,
  ],
  [
    SessionMeshSendMessageKind.Handoff,
    /\b(?:handing (?:this |it )?(?:off|over)|hand(?:ing)? over to|you (?:now )?own|taking over from|over to you|yours now)\b/i,
  ],
  [
    SessionMeshSendMessageKind.Decision,
    /\b(?:we(?:'re| are) going with|we decided|decided to|decision:|settled on|ruled out)\b/i,
  ],
  [
    SessionMeshSendMessageKind.Claim,
    /\b(?:i(?:'m| am) (?:taking|claiming|editing|implementing|working on|rewriting)|i(?:'ll| will) take|claiming|now editing|picking up)\b/i,
  ],
  [
    SessionMeshSendMessageKind.Discovery,
    /\b(?:root cause|found (?:the|a) (?:cause|bug|issue|problem|reason)|turns out|the reason is|is actually)\b/i,
  ],
  [
    SessionMeshSendMessageKind.Request,
    /\b(?:can you|could you|would you|please (?:check|review|verify|confirm|look|rerun)|need you to)\b/i,
  ],
];
const MIRROR_DEFAULT_KIND = SessionMeshSendMessageKind.Discovery;

export const SESSION_MESH_SUBJECT_JOINER = " — subject: ";
const MESH_CONTEXT_LINE_PATTERN = new RegExp(
  `\\[(?:${SESSION_MESH_MESSAGE_KIND.join("|")}); [0-9a-f]{8}-[0-9a-f]{4}-`,
  "i"
);

function isMeshEcho(text: string): boolean {
  return (
    text.includes(SESSION_MESH_SUBJECT_JOINER) ||
    MESH_CONTEXT_LINE_PATTERN.test(text)
  );
}
const HEADLINE_FALLBACK: Readonly<Record<SessionMeshSendMessageKind, string>> =
  {
    claim: "Sibling session claimed work",
    blocker: "Sibling session reported a blocker",
    discovery: "Sibling session reported a finding",
    decision: "Sibling session recorded a decision",
    handoff: "Sibling session handed work over",
    request: "Sibling session asked for a check",
  };

function textField(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  return typeof value === "string" ? value : "";
}

function matchAll(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => match[0]);
}

export function extractSessionMeshSubjects(
  text: string,
  workspaceRoot?: string
): {
  paths: string[];
  tickets: string[];
  subjects: string[];
} {
  const bounded = redactSecrets(text.slice(0, MAX_CLASSIFIED_TEXT));
  const paths = [
    ...new Set(
      matchAll(bounded, PATH_PATTERN)
        .map((path) => normalizeSubjectPath(path, workspaceRoot))
        .filter((path): path is string => path !== null)
    ),
  ].slice(0, MAX_SUBJECTS);
  const tickets = extractSessionMeshTicketSlugs(bounded);
  return {
    paths,
    tickets,
    subjects: [...new Set([...paths, ...tickets])].slice(0, MAX_SUBJECTS),
  };
}

function classifyKind(text: string): SessionMeshSendMessageKind | null {
  for (const [kind, pattern] of KIND_PATTERNS) {
    if (!pattern.test(text)) {
      continue;
    }
    if (kind === SessionMeshSendMessageKind.Blocker) {
      return BLOCKER_NEGATION.test(text) ? MIRROR_DEFAULT_KIND : kind;
    }
    return kind;
  }
  return MIRROR_DEFAULT_KIND;
}

function normalizeSubjectPath(
  path: string,
  workspaceRoot?: string
): string | null {
  let value = path.startsWith("./") ? path.slice(2) : path;
  if (value.startsWith("/")) {
    const root = workspaceRoot?.replace(TRAILING_SLASHES, "");
    if (!(root && value.startsWith(`${root}/`))) {
      return null;
    }
    value = value.slice(root.length + 1);
  }
  if (!value || value.includes("../") || value.length > MAX_PATH) {
    return null;
  }
  return value;
}

export function classifySessionMeshSendMessage(
  toolInput: unknown,
  workspaceRoot?: string
): SessionMeshSendMessageMirror | null {
  if (!toolInput || typeof toolInput !== "object" || Array.isArray(toolInput)) {
    return null;
  }
  const source = toolInput as Record<string, unknown>;
  const recap = textField(source, "summary");
  const text = [
    recap,
    textField(source, "message"),
    textField(source, "content"),
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_CLASSIFIED_TEXT);
  if (!text || isMeshEcho(text)) {
    return null;
  }
  const kind = classifyKind(text);
  if (!kind) {
    return null;
  }
  const { paths, tickets, subjects } = extractSessionMeshSubjects(
    text,
    workspaceRoot
  );
  if (!subjects.length && kind !== SessionMeshSendMessageKind.Blocker) {
    return null;
  }
  const headline =
    redactSecrets(recap).trim().slice(0, MAX_HEADLINE) ||
    HEADLINE_FALLBACK[kind];
  return { kind, headline, subjects, paths, tickets };
}

export function sessionMeshObservedToolText(
  toolName: unknown,
  toolInput: unknown
): string {
  if (
    toolName === SESSION_MESH_SEND_MESSAGE_TOOL ||
    !toolInput ||
    typeof toolInput !== "object"
  ) {
    return "";
  }
  const source = toolInput as Record<string, unknown>;
  return OBSERVED_TOOL_FIELDS.map((field) => source[field])
    .filter((value): value is string => typeof value === "string")
    .join("\n")
    .slice(0, MAX_OBSERVED_TOOL_TEXT);
}

export function extractSessionMeshTicketSlugs(text: string): string[] {
  return [
    ...new Set(
      matchAll(text.slice(0, MAX_CLASSIFIED_TEXT), TICKET_PATTERN).map((slug) =>
        slug.toUpperCase()
      )
    ),
  ].slice(0, MAX_SUBJECTS);
}

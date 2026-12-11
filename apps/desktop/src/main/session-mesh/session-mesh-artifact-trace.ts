import { sessionMeshLineageValidator } from "@repo/api/src/types/session-mesh";
import { redactSecrets } from "@repo/lib/security/redact-secrets";
import type { SessionMeshHookEvent } from "./session-mesh-hook-contract.js";
import {
  extractSessionMeshTicketSlugs,
  SESSION_MESH_SEND_MESSAGE_TOOL,
  sessionMeshObservedToolText,
} from "./session-mesh-send-message-relevance.js";
import { sessionMeshToolWork } from "./session-mesh-tool-work.js";
import {
  type SessionMeshWorkEvidence,
  type SessionMeshWorktreeBranch,
  SessionMeshWorkVerb,
  sessionMeshBranchSubjects,
} from "./session-mesh-work-evidence.js";

const MAX_TRACE_TEXT = 20_000;
const MAX_SUBJECTS = 20;
const PROMPT_FIELD = "prompt";
const PR_URL_PATTERN = /\b(github\.com\/[\w.-]+\/[\w.-]+)\/pull\/(\d{1,7})\b/gi;
const PR_COMMAND_PATTERN =
  /\bgh\s+pr\s+(?:view|checkout|diff|review|checks|comment|merge|edit)\s+#?(\d{1,7})\b/i;
const PR_SLUG_PATTERN = /\bPR-(\d{1,7})\b/i;
const PR_HASH_PATTERN = /(?:^|[\s([,])#(\d{2,7})\b/;
const PR_PATTERNS = [
  PR_COMMAND_PATTERN,
  PR_SLUG_PATTERN,
  PR_HASH_PATTERN,
] as const;
const ARTIFACT_UUID_PATTERN =
  /\b(?:artifacts?|documents?|features?|issues?|plans?|prds?)[/=]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/gi;

export const SessionMeshArtifactInteraction = {
  DependencyFound: "dependency_found",
  Reviewing: "reviewing",
  Planning: "planning",
  Implementing: "implementing",
} as const;
export type SessionMeshArtifactInteraction =
  (typeof SessionMeshArtifactInteraction)[keyof typeof SessionMeshArtifactInteraction];

const INTERACTION_PATTERNS: ReadonlyArray<
  readonly [SessionMeshArtifactInteraction, RegExp]
> = [
  [
    SessionMeshArtifactInteraction.DependencyFound,
    /\b(?:depends? on|dependency|dependencies|blocked by|prerequisite|prereq|is blocking|must land (?:first|before))\b/i,
  ],
  [
    SessionMeshArtifactInteraction.Reviewing,
    /\b(?:review(?:ing|ed|s)?|code.?review|visual.?qa|logical.?qa|design.?review|critique|vqa|address(?:ing)? (?:the )?(?:review )?comments)\b/i,
  ],
  [
    SessionMeshArtifactInteraction.Planning,
    /\b(?:plan(?:ning|ned|s)?|implementation plan|scope (?:out|the)|break (?:this |it )?down|decompose|design (?:the )?approach)\b/i,
  ],
  [
    SessionMeshArtifactInteraction.Implementing,
    /\b(?:implement(?:ing|ed|s)?|build(?:ing)?|fix(?:ing|ed)?|refactor(?:ing)?|writ(?:e|ing)|land(?:ing)?|ship(?:ping)?|work(?:ing)? on|pick(?:ing)? up)\b/i,
  ],
];

export type SessionMeshTraceSubjects = {
  symbols: string[];
  pullRequest?: string;
  artifactIds: string[];
  claims: SessionMeshTraceClaim[];
  statedIntent?: SessionMeshStatedIntent;
};

export type SessionMeshTraceClaim = {
  interaction: SessionMeshArtifactInteraction;
  symbols: string[];
  pullRequest?: string;
};

export type SessionMeshStatedIntent = {
  interaction: SessionMeshClaimInteraction;
  subjects: string[];
};
type SessionMeshClaimInteraction = Exclude<
  SessionMeshArtifactInteraction,
  typeof SessionMeshArtifactInteraction.DependencyFound
>;

export type SessionMeshTraceContext = {
  branch?: string;
  editing?: boolean;
  worktreeBranch?: SessionMeshWorktreeBranch;
  intent?: SessionMeshStatedIntent;
};

const EMPTY_TRACE: SessionMeshTraceSubjects = {
  symbols: [],
  artifactIds: [],
  claims: [],
};

function traceText(event: SessionMeshHookEvent): string {
  const prompt = event.data[PROMPT_FIELD];
  const text = [
    typeof prompt === "string" ? prompt : "",
    sessionMeshObservedToolText(event.data.tool_name, event.data.tool_input),
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_TRACE_TEXT);
  return text ? redactSecrets(text) : "";
}

function classifyInteraction(
  text: string
): SessionMeshArtifactInteraction | null {
  for (const [interaction, pattern] of INTERACTION_PATTERNS) {
    if (pattern.test(text)) {
      return interaction;
    }
  }
  return null;
}

export function extractSessionMeshPullRequest(
  text: string,
  repository: string
): string | undefined {
  for (const [, urlRepository, digits] of text.matchAll(PR_URL_PATTERN)) {
    if (digits && urlRepository?.toLowerCase() === repository.toLowerCase()) {
      return `#${Number(digits)}`;
    }
  }
  for (const pattern of PR_PATTERNS) {
    const digits = pattern.exec(text)?.[1];
    if (digits) {
      return `#${Number(digits)}`;
    }
  }
  return undefined;
}

export function extractSessionMeshArtifactUuids(text: string): string[] {
  return [
    ...new Set(
      [...text.matchAll(ARTIFACT_UUID_PATTERN)]
        .map((match) => match[1]?.toLowerCase())
        .filter(
          (id): id is string =>
            Boolean(id) &&
            sessionMeshLineageValidator.safeParse({ artifactIds: [id] }).success
        )
    ),
  ].slice(0, MAX_SUBJECTS);
}

export function sessionMeshTraceSubjects(
  event: SessionMeshHookEvent,
  repository: string,
  context: SessionMeshTraceContext = {}
): SessionMeshTraceSubjects {
  const tool = sessionMeshToolWork(event, repository, context);
  if (tool) {
    return toolTrace(tool, context.intent);
  }
  const claims = context.editing
    ? workClaims(
        [{ subjects: sessionMeshBranchSubjects(context.branch) }],
        context.intent
      )
    : [];
  const text = traceText(event);
  if (!text) {
    return { ...EMPTY_TRACE, claims };
  }
  const pullRequest = extractSessionMeshPullRequest(text, repository);
  const symbols = [
    ...new Set([
      ...extractSessionMeshTicketSlugs(text),
      ...(pullRequest ? [`PR-${pullRequest.slice(1)}`] : []),
    ]),
  ].slice(0, MAX_SUBJECTS);
  const artifactIds = extractSessionMeshArtifactUuids(text);
  const named = symbols.length > 0 || artifactIds.length > 0;
  const mirrored = event.data.tool_name === SESSION_MESH_SEND_MESSAGE_TOOL;
  const stated = mirrored ? null : classifyInteraction(text);
  const base = {
    symbols,
    artifactIds,
    ...(pullRequest ? { pullRequest } : {}),
  };
  if (stated === SessionMeshArtifactInteraction.DependencyFound) {
    return named
      ? { ...base, claims: [{ interaction: stated, symbols }] }
      : { ...base, claims };
  }
  return {
    ...base,
    claims,
    ...(stated && isPromptEvent(event)
      ? { statedIntent: { interaction: stated, subjects: symbols } }
      : {}),
  };
}

export function sessionMeshNextIntent(
  event: SessionMeshHookEvent,
  trace: SessionMeshTraceSubjects,
  retained: SessionMeshStatedIntent | undefined
): SessionMeshStatedIntent | undefined {
  return isPromptEvent(event) ? trace.statedIntent : retained;
}

function isPromptEvent(event: SessionMeshHookEvent): boolean {
  return typeof event.data[PROMPT_FIELD] === "string";
}

function toolTrace(
  work: SessionMeshWorkEvidence[],
  intent: SessionMeshStatedIntent | undefined
): SessionMeshTraceSubjects {
  const pullRequest = work.find((piece) => piece.pullRequest)?.pullRequest;
  return {
    symbols: [...new Set(work.flatMap((piece) => piece.subjects))].slice(
      0,
      MAX_SUBJECTS
    ),
    artifactIds: [],
    ...(pullRequest ? { pullRequest } : {}),
    claims: workClaims(work, intent),
  };
}

function workClaims(
  work: SessionMeshWorkEvidence[],
  intent: SessionMeshStatedIntent | undefined
): SessionMeshTraceClaim[] {
  const claims = new Map<string, SessionMeshTraceClaim>();
  for (const piece of work) {
    if (piece.subjects.length === 0) {
      continue;
    }
    const interaction = workInteraction(piece, intent);
    const key = `${interaction}:${piece.pullRequest ?? ""}`;
    const claim = claims.get(key) ?? {
      interaction,
      symbols: [],
      ...(piece.pullRequest ? { pullRequest: piece.pullRequest } : {}),
    };
    claim.symbols = [...new Set([...claim.symbols, ...piece.subjects])].slice(
      0,
      MAX_SUBJECTS
    );
    claims.set(key, claim);
  }
  return [...claims.values()];
}

function workInteraction(
  work: SessionMeshWorkEvidence,
  intent: SessionMeshStatedIntent | undefined
): SessionMeshArtifactInteraction {
  if (work.verb === SessionMeshWorkVerb.Reviewing) {
    return SessionMeshArtifactInteraction.Reviewing;
  }
  if (
    intent &&
    (intent.subjects.length === 0 ||
      intent.subjects.some((subject) => work.subjects.includes(subject)))
  ) {
    return intent.interaction;
  }
  return SessionMeshArtifactInteraction.Implementing;
}

import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import {
  SESSION_MESH_TOOL_GAP_MESSAGES,
  SESSION_MESH_TOOL_HELP,
  SESSION_MESH_TOOL_MESSAGES,
} from "@repo/api/src/types/session-mesh-copy";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import {
  SESSION_MESH_HANDLER_LISTENER_UNAVAILABLE_ERROR,
  SESSION_MESH_HANDLER_NO_TOKEN_ERROR,
  SessionMeshCommandOperation,
  SessionMeshCommandPrincipal,
  sessionMeshShellQuote,
} from "@repo/api/src/types/session-mesh-local";
import { z } from "zod";
import {
  MESH_COMMAND_ALIASES,
  MESH_COMMANDS,
  type MeshCommandSpec,
  MeshPaging,
  MeshUsageError,
  type ParsedValues,
} from "./commands.js";
import { MeshExitCode, MeshToolErrorCode } from "./exit-codes.js";
import {
  type HandlerOutcome,
  type HandlerRequest,
  runHandler,
} from "./handler-process.js";
import { publishWithRetries } from "./idempotency.js";
import { type MeshHome, resolveMeshHome } from "./mesh-home.js";
import { DEFAULT_MAX_PAGES, walkContext, walkCursor } from "./pagination.js";
import {
  type MeshOutput,
  renderHuman,
  renderJson,
  terminalSafe,
} from "./render.js";

const GLOBAL_OPTIONS = {
  json: { type: "boolean" },
  "agent-id": { type: "string" },
  harness: { type: "string" },
  handler: { type: "string" },
  "idempotency-key": { type: "string" },
  page: { type: "boolean" },
  cursor: { type: "string" },
  "max-pages": { type: "string" },
} as const;

const SESSION_VARIABLE: Record<SessionMeshHarness, string> = {
  claude: "CLAUDE_CODE_SESSION_ID",
  codex: "CODEX_THREAD_ID",
  grok: "GROK_SESSION_ID",
};

export type MeshRunDeps = {
  env: NodeJS.ProcessEnv;
  cwd: string;
  platform: NodeJS.Platform;
  homeDir: string;
  toolDirectory: string;
  execPath: string;
  version: string;
  runHandler?: (request: HandlerRequest) => Promise<HandlerOutcome>;
  newKey?: () => string;
  pause?: (ms: number) => Promise<void>;
  isAlive?: (pid: number) => boolean;
};

type MeshRunResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export async function runMeshCli(
  argv: string[],
  deps: MeshRunDeps
): Promise<MeshRunResult> {
  const json = argv.includes("--json");
  const split = splitLeadingOptions(argv);
  if (split.kind === LeadingOption.Version) {
    return {
      exitCode: MeshExitCode.Ok,
      stdout: `${deps.version}\n`,
      stderr: "",
    };
  }
  if (split.kind === LeadingOption.Help) {
    return {
      exitCode: MeshExitCode.Ok,
      stdout: SESSION_MESH_TOOL_HELP,
      stderr: "",
    };
  }
  if (split.kind === LeadingOption.Invalid) {
    return finish(
      json,
      usageFailure(
        "",
        "closedloop-mesh",
        new MeshUsageError(MeshToolErrorCode.Usage, split.token)
      )
    );
  }
  const { name, args } = split;
  if (name === undefined) {
    return {
      exitCode: MeshExitCode.Usage,
      stdout: "",
      stderr: SESSION_MESH_TOOL_HELP,
    };
  }
  const spec = MESH_COMMANDS.get(MESH_COMMAND_ALIASES[name] ?? name);
  if (!spec) {
    return finish(
      json,
      failure(
        name,
        MeshExitCode.Usage,
        MeshToolErrorCode.Usage,
        SESSION_MESH_TOOL_GAP_MESSAGES.unknownCommand(name)
      )
    );
  }
  let invocation: Invocation;
  try {
    invocation = prepare(spec, name, args, deps);
  } catch (error) {
    if (error instanceof MeshUsageError) {
      return finish(json, usageFailure(spec.operation, name, error));
    }
    throw error;
  }
  return finish(invocation.json, await execute(invocation, deps));
}

const LeadingOption = {
  Command: "command",
  Version: "version",
  Help: "help",
  Invalid: "invalid",
} as const;

function splitLeadingOptions(argv: string[]):
  | {
      kind: typeof LeadingOption.Command;
      name: string | undefined;
      args: string[];
    }
  | { kind: typeof LeadingOption.Version }
  | { kind: typeof LeadingOption.Help }
  | { kind: typeof LeadingOption.Invalid; token: string } {
  const leading: string[] = [];
  let index = 0;
  for (; index < argv.length; index++) {
    const token = argv[index] ?? "";
    if (!token.startsWith("-")) {
      break;
    }
    if (token === "--version") {
      return { kind: LeadingOption.Version };
    }
    if (token === "--help" || token === "-h") {
      return { kind: LeadingOption.Help };
    }
    const [flag = "", inline] = token.slice(2).split("=", 2);
    const option = Object.entries(GLOBAL_OPTIONS).find(
      ([name]) => name === flag
    )?.[1];
    if (!(token.startsWith("--") && option)) {
      return { kind: LeadingOption.Invalid, token };
    }
    leading.push(token);
    if (option.type === "string" && inline === undefined) {
      index++;
      const value = argv[index];
      if (value === undefined) {
        return { kind: LeadingOption.Invalid, token };
      }
      leading.push(value);
    }
  }
  return {
    kind: LeadingOption.Command,
    name: argv[index],
    args: [...leading, ...argv.slice(index + 1)],
  };
}

type Invocation = {
  spec: MeshCommandSpec;
  name: string;
  values: ParsedValues;
  payload: Record<string, unknown>;
  envelope: Record<string, unknown>;
  harness: SessionMeshHarness;
  person: boolean;
  json: boolean;
  maxPages: number;
};

type Outcome = { exitCode: number; output: MeshOutput; notice?: string };

function prepare(
  spec: MeshCommandSpec,
  name: string,
  args: string[],
  deps: MeshRunDeps
): Invocation {
  let parsed: { values: ParsedValues; positionals: string[] };
  try {
    parsed = parseArgs({
      args,
      options: { ...GLOBAL_OPTIONS, ...spec.options },
      strict: true,
      allowPositionals: true,
    });
  } catch (error) {
    const flag =
      error instanceof Error
        ? PARSE_ERROR_FLAG.exec(error.message)?.[1]
        : undefined;
    throw new MeshUsageError(MeshToolErrorCode.Usage, flag);
  }
  const { values, positionals } = parsed;
  const harness = resolveHarness(values.harness, deps.env);
  const agentId = optionalString(values["agent-id"]);
  const person =
    values.harness === undefined &&
    agentId === undefined &&
    !deps.env[SESSION_VARIABLE[harness]];
  const payload = spec.payload(values, positionals);
  if (
    person &&
    spec.operation === SessionMeshCommandOperation.Publish &&
    !("recipientAgentIds" in payload)
  ) {
    throw new MeshUsageError(MeshToolErrorCode.RecipientRequired);
  }
  return {
    spec,
    name,
    values,
    payload,
    envelope: {
      ...(agentId === undefined ? {} : { agentId }),
      ...(person ? { principal: SessionMeshCommandPrincipal.Person } : {}),
    },
    harness,
    person,
    json: values.json === true,
    maxPages: maxPages(values["max-pages"]),
  };
}

async function execute(
  invocation: Invocation,
  deps: MeshRunDeps
): Promise<Outcome> {
  const { spec } = invocation;
  const home = resolveMeshHome({
    platform: deps.platform,
    homeDir: deps.homeDir,
    env: deps.env,
    toolDirectory: deps.toolDirectory,
    explicitHandler: optionalString(invocation.values.handler),
    isAlive: deps.isAlive,
  });
  if (!home) {
    return failure(
      spec.operation,
      MeshExitCode.DesktopUnavailable,
      MeshToolErrorCode.HandlerNotFound,
      SESSION_MESH_TOOL_MESSAGES.handlerNotFound
    );
  }
  const unavailable = desktopUnavailable(home, invocation);
  if (unavailable) {
    return unavailable;
  }
  const run = (payload: Record<string, unknown>) =>
    (deps.runHandler ?? runHandler)({
      execPath: deps.execPath,
      handler: home.handler,
      harness: invocation.harness,
      command: { ...invocation.envelope, operation: spec.operation, payload },
      env: deps.env,
      cwd: deps.cwd,
    });
  if (spec.publishes) {
    return publish(invocation, run, deps);
  }
  if (spec.paging && invocation.values.page !== true) {
    return walk(invocation, run);
  }
  const cursor = optionalString(invocation.values.cursor);
  const outcome = await run(
    spec.paging && cursor !== undefined
      ? { ...invocation.payload, cursor }
      : invocation.payload
  );
  return single(spec.operation, outcome, spec.paging?.kind);
}

function desktopUnavailable(
  home: MeshHome,
  invocation: Invocation
): Outcome | null {
  const operation = invocation.spec.operation;
  const code = MeshExitCode.DesktopUnavailable;
  if (!home.capabilities) {
    return failure(
      operation,
      code,
      MeshToolErrorCode.CapabilitiesMissing,
      SESSION_MESH_TOOL_MESSAGES.capabilitiesMissing
    );
  }
  if (!home.capabilities.operations.includes(operation)) {
    return failure(
      operation,
      code,
      MeshToolErrorCode.OperationUnsupported,
      SESSION_MESH_TOOL_MESSAGES.operationUnsupported(invocation.name)
    );
  }
  if (
    invocation.person &&
    !home.capabilities.principals?.includes(SessionMeshCommandPrincipal.Person)
  ) {
    return failure(
      operation,
      code,
      MeshToolErrorCode.PersonUnsupported,
      SESSION_MESH_TOOL_GAP_MESSAGES.personUnsupported
    );
  }
  if (!home.live) {
    return failure(
      operation,
      code,
      MeshToolErrorCode.RuntimeNotLive,
      SESSION_MESH_TOOL_MESSAGES.runtimeNotLive
    );
  }
  return null;
}

async function publish(
  invocation: Invocation,
  run: (payload: Record<string, unknown>) => Promise<HandlerOutcome>,
  deps: MeshRunDeps
): Promise<Outcome> {
  const operation = invocation.spec.operation;
  const idempotencyKey =
    optionalString(invocation.values["idempotency-key"]) ??
    (deps.newKey ?? randomUUID)();
  const { outcome, unknown } = await publishWithRetries(
    () => run({ ...invocation.payload, idempotencyKey }),
    deps.pause ?? pause
  );
  if (unknown) {
    return {
      exitCode: MeshExitCode.OutcomeUnknown,
      output: {
        ok: false,
        operation,
        ...(outcome.kind === "result" ? { result: outcome.commandResult } : {}),
        idempotencyKey,
        error: {
          code: MeshToolErrorCode.OutcomeUnknown,
          message: SESSION_MESH_TOOL_MESSAGES.outcomeUnknown(idempotencyKey),
        },
      },
    };
  }
  if (
    outcome.kind === "result" &&
    refusedPublication.safeParse(outcome.commandResult).success
  ) {
    return {
      exitCode: MeshExitCode.Refused,
      output: {
        ok: false,
        operation,
        result: outcome.commandResult,
        idempotencyKey,
        error: { code: MeshToolErrorCode.DesktopRefused },
      },
    };
  }
  const result = single(operation, outcome);
  return { ...result, output: { ...result.output, idempotencyKey } };
}

async function walk(
  invocation: Invocation,
  run: (payload: Record<string, unknown>) => Promise<HandlerOutcome>
): Promise<Outcome> {
  const { spec, payload, maxPages: limit } = invocation;
  const firstCursor = optionalString(invocation.values.cursor);
  const walked =
    spec.paging?.kind === MeshPaging.Context
      ? await walkContext({
          maxPages: limit,
          first: definedCursors(
            firstCursor,
            optionalString(payload.inboxCursor)
          ),
          fetchPage: (cursors) => {
            const { inboxCursor: _first, ...rest } = payload;
            return run({ ...rest, ...cursors });
          },
        })
      : await walkCursor({
          items: spec.paging?.items ?? "items",
          maxPages: limit,
          firstCursor,
          fetchPage: (cursor) =>
            run(cursor === undefined ? payload : { ...payload, cursor }),
        });
  if (walked.kind === "failed") {
    const failed = walked.malformed
      ? failure(
          spec.operation,
          MeshExitCode.Refused,
          MeshToolErrorCode.MalformedPage
        )
      : single(spec.operation, walked.outcome);
    return {
      exitCode: failed.exitCode,
      output: {
        ...failed.output,
        ...(walked.partial
          ? {
              result: walked.partial.result,
              ...nextFields(walked.partial.next),
            }
          : {}),
        complete: false,
      },
    };
  }
  const capped = !walked.complete && walked.next ? walked.next : null;
  return {
    exitCode: MeshExitCode.Ok,
    output: {
      ok: true,
      operation: spec.operation,
      result: walked.result,
      complete: walked.complete,
      ...(capped ? nextFields(capped) : {}),
    },
    ...(capped
      ? {
          notice: SESSION_MESH_TOOL_MESSAGES.listCapped(
            walked.pages,
            continuationFlags(capped)
          ),
        }
      : {}),
  };
}

function single(
  operation: SessionMeshCommandOperation,
  outcome: HandlerOutcome,
  paging?: MeshPaging
): Outcome {
  if (outcome.kind === "result") {
    const next = paging ? pageContinuation(outcome.commandResult, paging) : {};
    if (next === null) {
      return failure(
        operation,
        MeshExitCode.Refused,
        MeshToolErrorCode.MalformedPage
      );
    }
    return {
      exitCode: MeshExitCode.Ok,
      output: {
        ok: true,
        operation,
        result: outcome.commandResult,
        ...(paging ? { complete: Object.keys(next).length === 0 } : {}),
        ...nextFields(next),
      },
    };
  }
  if (
    outcome.kind === "refused" &&
    outcome.error === SESSION_MESH_HANDLER_LISTENER_UNAVAILABLE_ERROR
  ) {
    return failure(
      operation,
      MeshExitCode.DesktopUnavailable,
      MeshToolErrorCode.RuntimeNotLive,
      SESSION_MESH_TOOL_MESSAGES.runtimeNotLive
    );
  }
  if (
    outcome.kind === "refused" &&
    outcome.error !== SESSION_MESH_HANDLER_NO_TOKEN_ERROR
  ) {
    return failure(
      operation,
      MeshExitCode.Refused,
      MeshToolErrorCode.DesktopRefused,
      outcome.error
    );
  }
  return failure(
    operation,
    MeshExitCode.DesktopUnavailable,
    MeshToolErrorCode.HandlerUnavailable,
    SESSION_MESH_TOOL_GAP_MESSAGES.handlerUnavailable
  );
}

function failure(
  operation: string,
  exitCode: number,
  code: MeshToolErrorCode,
  message?: string
): Outcome {
  return {
    exitCode,
    output: {
      ok: false,
      operation,
      error: message === undefined ? { code } : { code, message },
    },
  };
}

function usageFailure(
  operation: string,
  command: string,
  error: MeshUsageError
): Outcome {
  const detail = error.message === error.code ? undefined : error.message;
  return failure(
    operation,
    MeshExitCode.Usage,
    error.code,
    error.code === MeshToolErrorCode.RecipientRequired
      ? SESSION_MESH_TOOL_GAP_MESSAGES.recipientRequired
      : SESSION_MESH_TOOL_GAP_MESSAGES.invalidArguments(command, detail)
  );
}

const PARSE_ERROR_FLAG = /'(-{1,2}[^'\s]+)/;

function finish(json: boolean, outcome: Outcome): MeshRunResult {
  if (json) {
    return {
      exitCode: outcome.exitCode,
      stdout: renderJson(outcome.output),
      stderr: "",
    };
  }
  const human = renderHuman(outcome.output);
  return {
    exitCode: outcome.exitCode,
    stdout: human.stdout,
    stderr: outcome.notice
      ? `${human.stderr}${terminalSafe(outcome.notice)}\n`
      : human.stderr,
  };
}

function resolveHarness(
  flag: ParsedValues[string],
  env: NodeJS.ProcessEnv
): SessionMeshHarness {
  const named = Object.values(SessionMeshHarness).find(
    (harness) => harness === flag
  );
  if (named) {
    return named;
  }
  if (flag !== undefined) {
    throw new MeshUsageError(MeshToolErrorCode.Usage, "--harness");
  }
  if (env.GROK_SESSION_ID) {
    return SessionMeshHarness.Grok;
  }
  return env.CODEX_THREAD_ID
    ? SessionMeshHarness.Codex
    : SessionMeshHarness.Claude;
}

function maxPages(value: ParsedValues[string]): number {
  if (value === undefined) {
    return DEFAULT_MAX_PAGES;
  }
  const pages = Number(value);
  if (typeof value !== "string" || !Number.isSafeInteger(pages) || pages < 1) {
    throw new MeshUsageError(MeshToolErrorCode.Usage, "--max-pages");
  }
  return Math.min(pages, MAX_PAGES_LIMIT);
}

const MAX_PAGES_LIMIT = 100;

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function definedCursors(
  cursor: string | undefined,
  inboxCursor: string | undefined
) {
  return {
    ...(cursor === undefined ? {} : { cursor }),
    ...(inboxCursor === undefined ? {} : { inboxCursor }),
  };
}

function nextFields(
  next: Record<string, string>
): Pick<MeshOutput, "nextCursor" | "nextInboxCursor"> {
  return {
    ...(next.cursor === undefined ? {} : { nextCursor: next.cursor }),
    ...(next.inboxCursor === undefined
      ? {}
      : { nextInboxCursor: next.inboxCursor }),
  };
}

const pageCursors = z.object({
  nextCursor: z.string().min(1).optional(),
  nextRosterCursor: z.string().min(1).optional(),
  nextInboxCursor: z.string().min(1).optional(),
});

function pageContinuation(
  result: unknown,
  paging: MeshPaging
): Record<string, string> | null {
  const parsed = pageCursors.safeParse(result);
  if (!parsed.success) {
    return null;
  }
  const cursors =
    paging === MeshPaging.Context
      ? {
          cursor: parsed.data.nextRosterCursor,
          inboxCursor: parsed.data.nextInboxCursor,
        }
      : { cursor: parsed.data.nextCursor };
  return Object.fromEntries(
    Object.entries(cursors).filter(
      (entry): entry is [string, string] => entry[1] !== undefined
    )
  );
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function continuationFlags(next: Record<string, string>): string {
  return [
    ...(next.cursor === undefined
      ? []
      : [`--cursor ${sessionMeshShellQuote(next.cursor)}`]),
    ...(next.inboxCursor === undefined
      ? []
      : [`--inbox-cursor ${sessionMeshShellQuote(next.inboxCursor)}`]),
  ].join(" ");
}

const refusedPublication = z.object({ accepted: z.literal(false) });

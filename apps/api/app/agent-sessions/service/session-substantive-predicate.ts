import { Prisma } from "@repo/database";

export const SESSION_SUBSTANTIVE_SIGNALS = [
  "turns",
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "toolUseCount",
  "componentInvocationCount",
] as const;

export type SessionSubstantiveSignal =
  (typeof SESSION_SUBSTANTIVE_SIGNALS)[number];

export const SessionSubstantiveAlias = {
  SessionDetail: "sd",
} as const;

export type SessionSubstantiveAlias =
  (typeof SessionSubstantiveAlias)[keyof typeof SessionSubstantiveAlias];

const PRISMA_ARMS: Record<
  SessionSubstantiveSignal,
  Prisma.SessionDetailWhereInput
> = {
  turns: { turns: { gt: 0 } },
  inputTokens: { inputTokens: { gt: 0 } },
  outputTokens: { outputTokens: { gt: 0 } },
  cacheReadTokens: { cacheReadTokens: { gt: 0 } },
  cacheWriteTokens: { cacheWriteTokens: { gt: 0 } },
  toolUseCount: { toolUseCount: { gt: 0 } },
  componentInvocationCount: { componentInvocationCount: { gt: 0 } },
};

const SIGNAL_COLUMNS: Record<SessionSubstantiveSignal, string> = {
  turns: "turns",
  inputTokens: "input_tokens",
  outputTokens: "output_tokens",
  cacheReadTokens: "cache_read_tokens",
  cacheWriteTokens: "cache_write_tokens",
  toolUseCount: "tool_use_count",
  componentInvocationCount: "component_invocation_count",
};

const SIGNAL_IS_NULLABLE: Record<SessionSubstantiveSignal, boolean> = {
  turns: true,
  inputTokens: false,
  outputTokens: false,
  cacheReadTokens: false,
  cacheWriteTokens: false,
  toolUseCount: false,
  componentInvocationCount: false,
};

const SIGNAL_IMPLIES_PRICEABLE_WORK: Record<SessionSubstantiveSignal, boolean> =
  {
    turns: true,
    inputTokens: true,
    outputTokens: true,
    cacheReadTokens: true,
    cacheWriteTokens: true,
    toolUseCount: true,
    componentInvocationCount: false,
  };

export const SESSION_PRICEABLE_SIGNALS: readonly SessionSubstantiveSignal[] =
  SESSION_SUBSTANTIVE_SIGNALS.filter(
    (signal) => SIGNAL_IMPLIES_PRICEABLE_WORK[signal]
  );

export const SESSION_SUBSTANTIVE_WHERE: Prisma.SessionDetailWhereInput = {
  OR: SESSION_SUBSTANTIVE_SIGNALS.map((signal) => PRISMA_ARMS[signal]),
};

export const SESSION_PRICEABLE_WHERE: Prisma.SessionDetailWhereInput = {
  OR: SESSION_PRICEABLE_SIGNALS.map((signal) => PRISMA_ARMS[signal]),
};

export function sessionSubstantiveSql(
  alias: SessionSubstantiveAlias,
  signals: readonly SessionSubstantiveSignal[] = SESSION_SUBSTANTIVE_SIGNALS
): Prisma.Sql {
  return Prisma.sql`(${Prisma.join(
    signals.map((signal) => substantiveSqlArm(alias, signal)),
    " OR "
  )})`;
}

function substantiveSqlArm(
  alias: SessionSubstantiveAlias,
  signal: SessionSubstantiveSignal
): Prisma.Sql {
  const column = Prisma.raw(`${alias}.${SIGNAL_COLUMNS[signal]}`);
  if (SIGNAL_IS_NULLABLE[signal]) {
    return Prisma.sql`COALESCE(${column}, 0) > 0`;
  }
  return Prisma.sql`${column} > 0`;
}

const SIGNAL_IS_TOKEN_USAGE: Record<SessionSubstantiveSignal, boolean> = {
  turns: false,
  inputTokens: true,
  outputTokens: true,
  cacheReadTokens: true,
  cacheWriteTokens: true,
  toolUseCount: false,
  componentInvocationCount: false,
};

export const SESSION_TOKEN_USAGE_SIGNALS: readonly SessionSubstantiveSignal[] =
  SESSION_SUBSTANTIVE_SIGNALS.filter((signal) => SIGNAL_IS_TOKEN_USAGE[signal]);

export const SESSION_TOKEN_USAGE_WHERE: Prisma.SessionDetailWhereInput = {
  OR: SESSION_TOKEN_USAGE_SIGNALS.map((signal) => PRISMA_ARMS[signal]),
};

import { log } from "@repo/observability/log";
import { z } from "zod";

const prismaErrorCodeSchema = z.object({ code: z.string() }).passthrough();
const prismaP2002MetaSchema = z
  .object({
    code: z.literal("P2002"),
    meta: z.object({ target: z.unknown().optional() }),
  })
  .passthrough();
const SQL_STATE_PATTERN = /^[0-9A-Z]{5}$/;
const PRISMA_ERROR_CODE_PATTERN = /^P[1-9]\d{3}$/;
const prismaRawQueryMetaSchema = z
  .object({
    code: z.literal("P2010"),
    meta: z.object({ code: z.string() }).passthrough(),
  })
  .passthrough();

const prismaRawQueryDriverAdapterSchema = z
  .object({
    code: z.literal("P2010"),
    meta: z
      .object({
        driverAdapterError: z
          .object({
            cause: z.object({ originalCode: z.string() }).passthrough(),
          })
          .passthrough(),
      })
      .passthrough(),
  })
  .passthrough();

export const basicUserSelect = {
  select: {
    id: true,
    email: true,
    firstName: true,
    lastName: true,
    avatarUrl: true,
  },
} as const;

export function getPrismaErrorCode(error: unknown): string | undefined {
  const parsed = prismaErrorCodeSchema.safeParse(error);
  return parsed.success ? parsed.data.code : undefined;
}

export function getPrismaP2002Target(error: unknown): unknown {
  const parsed = prismaP2002MetaSchema.safeParse(error);
  return parsed.success ? parsed.data.meta.target : undefined;
}

export function matchesPrismaP2002Target(
  error: unknown,
  matches: (target: unknown) => boolean
): boolean {
  const target = getPrismaP2002Target(error);
  if (target != null && matches(target)) {
    return true;
  }
  const constraint = getPrismaP2002ConstraintTarget(error);
  if (constraint != null) {
    return matches(constraint);
  }
  if (getPrismaErrorCode(error) === "P2002") {
    log.warn(
      "P2002 carried neither target shape; conflict branch cannot fire",
      {
        code: "P2002",
        meta: {
          targetType: target == null ? "absent" : typeof target,
          constraintPresent: false,
        },
      }
    );
  }
  return false;
}

const prismaP2002ConstraintSchema = z
  .object({
    code: z.literal("P2002"),
    meta: z
      .object({
        driverAdapterError: z
          .object({
            cause: z
              .object({
                constraint: z.union([
                  z.object({ fields: z.array(z.string()) }),
                  z.object({ index: z.string() }),
                ]),
              })
              .passthrough(),
          })
          .passthrough(),
      })
      .passthrough(),
  })
  .passthrough();

export function getPrismaP2002ConstraintTarget(error: unknown): unknown {
  const parsed = prismaP2002ConstraintSchema.safeParse(error);
  if (!parsed.success) {
    return undefined;
  }
  const { constraint } = parsed.data.meta.driverAdapterError.cause;
  return "fields" in constraint ? constraint.fields : constraint.index;
}

export function getPrismaRawQuerySqlState(error: unknown): string | undefined {
  const metaParsed = prismaRawQueryMetaSchema.safeParse(error);
  if (metaParsed.success && isDriverSqlState(metaParsed.data.meta.code)) {
    return metaParsed.data.meta.code;
  }

  const adapterParsed = prismaRawQueryDriverAdapterSchema.safeParse(error);
  if (adapterParsed.success) {
    return adapterParsed.data.meta.driverAdapterError.cause.originalCode;
  }

  const code = getPrismaErrorCode(error);
  return code !== undefined && isDriverSqlState(code) ? code : undefined;
}

function isDriverSqlState(candidate: string): boolean {
  return (
    SQL_STATE_PATTERN.test(candidate) &&
    !PRISMA_ERROR_CODE_PATTERN.test(candidate)
  );
}

const prismaDriverAdapterSqlStateSchema = z
  .object({
    meta: z
      .object({
        driverAdapterError: z
          .object({
            cause: z.object({ originalCode: z.string() }).passthrough(),
          })
          .passthrough(),
      })
      .passthrough(),
  })
  .passthrough();

export function getPrismaDriverAdapterSqlState(
  error: unknown
): string | undefined {
  const parsed = prismaDriverAdapterSqlStateSchema.safeParse(error);
  const code = parsed.success
    ? parsed.data.meta.driverAdapterError.cause.originalCode
    : undefined;
  return code !== undefined && isDriverSqlState(code) ? code : undefined;
}

export const QUERY_CANCELED_SQLSTATE = "57014";

const PRISMA_INCONSISTENT_COLUMN_DATA = "P2023";
const UNKNOWN_ENUM_VALUE_LINE = /.*not found in enum.*/;

export function isUnknownEnumValueError(error: unknown): error is Error {
  return (
    getPrismaErrorCode(error) === PRISMA_INCONSISTENT_COLUMN_DATA &&
    error instanceof Error &&
    UNKNOWN_ENUM_VALUE_LINE.test(error.message)
  );
}

export function unknownEnumValueLine(error: Error): string | undefined {
  return error.message.match(UNKNOWN_ENUM_VALUE_LINE)?.[0];
}

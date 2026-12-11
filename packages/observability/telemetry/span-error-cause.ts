import { SpanErrorTypeSchema } from "@closedloop-ai/telemetry-contract/span";
import { redactSensitiveText } from "../redact";

const ERROR_CODE_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const ERROR_TYPE_SEPARATOR = ".";
const ANONYMOUS_CONSTRUCTOR_NAMES: ReadonlySet<string> = new Set([
  "Object",
  "Function",
]);

export function resolveSpanErrorType(error: unknown): string | undefined {
  const className = errorClassName(error);
  if (!className) {
    return undefined;
  }

  const code = errorCode(error);
  const candidate = code
    ? `${className}${ERROR_TYPE_SEPARATOR}${code}`
    : className;

  if (redactSensitiveText(candidate) !== candidate) {
    return undefined;
  }

  const validated = SpanErrorTypeSchema.safeParse(candidate);
  return validated.success ? validated.data : undefined;
}

function errorClassName(error: unknown): string | undefined {
  if (error === null || typeof error !== "object") {
    return undefined;
  }

  const declared = nonEmptyString(
    safeRead(() =>
      safeRead(() => Object.hasOwn(error, "name"))
        ? (error as { name?: unknown }).name
        : undefined
    )
  );
  if (declared) {
    return declared;
  }

  const constructorName = nonEmptyString(
    safeRead(
      () => (error as { constructor?: { name?: unknown } }).constructor?.name
    )
  );
  if (constructorName && !ANONYMOUS_CONSTRUCTOR_NAMES.has(constructorName)) {
    return constructorName;
  }

  return nonEmptyString(safeRead(() => (error as { name?: unknown }).name));
}

function errorCode(error: unknown): string | undefined {
  const code = safeRead(() => (error as { code?: unknown }).code);
  if (typeof code !== "string") {
    return undefined;
  }
  return ERROR_CODE_PATTERN.test(code) ? code : undefined;
}

function safeRead<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim().length > 0) {
    return value;
  }
  return undefined;
}

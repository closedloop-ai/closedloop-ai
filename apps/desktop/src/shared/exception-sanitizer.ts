import {
  SECRET_VALUE_PATTERN,
  UNBOUNDED_SECRET_VALUE_PATTERN,
} from "@closedloop-ai/loops-api/secret-value-pattern";
import type { AppTelemetrySchema } from "@closedloop-ai/telemetry-contract/app";
import type {
  AppBootFailureKind,
  AppBootFailureOutcome,
} from "@closedloop-ai/telemetry-contract/app-boot-failure-kind";
import type { AppExceptionOrigin } from "@closedloop-ai/telemetry-contract/app-exception-origin";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";

export type DesktopExceptionTelemetryInput = {
  error: unknown;
  origin: AppExceptionOrigin;
  componentStack?: string;
  bootFailureKind?: AppBootFailureKind;
  bootFailureOutcome?: AppBootFailureOutcome;
};

export type DesktopExceptionTelemetryAttributesInput = {
  type: string;
  origin: AppExceptionOrigin;
  message?: string;
  stacktrace?: string;
  bootFailureKind?: AppBootFailureKind;
  bootFailureOutcome?: AppBootFailureOutcome;
};

export type SanitizedDesktopExceptionAttributes = {
  [TelemetryAttribute.ExceptionType]: string;
  [TelemetryAttribute.AppExceptionOrigin]: AppExceptionOrigin;
  [TelemetryAttribute.ExceptionMessage]?: string;
  [TelemetryAttribute.ExceptionStacktrace]?: string;
  [TelemetryAttribute.AppBootFailureKind]?: AppBootFailureKind;
  [TelemetryAttribute.AppBootFailureOutcome]?: AppBootFailureOutcome;
};

const NON_ERROR_EXCEPTION_TYPE = "NonErrorRejection";
const EMPTY_EXCEPTION_TYPE = "UnknownException";
const REDACTED_EXCEPTION_TEXT = "[redacted]";
const REDACTED_OVERLONG_EXCEPTION_TEXT = "[redacted-overlong]";
const REDACTED_PATH_TEXT = "[redacted-path]";
const REDACTED_URL_TEXT = "[redacted-url]";
const REDACTED_EMAIL_TEXT = "[redacted-email]";
const MAX_EXCEPTION_TYPE_LENGTH = 128;
const MAX_EXCEPTION_MESSAGE_LENGTH = 1024;
const MAX_EXCEPTION_STACKTRACE_LENGTH = 8192;
const MAX_SANITIZABLE_EXCEPTION_TEXT_LENGTH =
  MAX_EXCEPTION_STACKTRACE_LENGTH * 8;
const LAST_ASCII_CONTROL_CHARACTER_CODE = 31;
const DELETE_CONTROL_CHARACTER_CODE = 127;
const HORIZONTAL_TAB_CHARACTER_CODE = 9;
const LINE_FEED_CHARACTER_CODE = 10;
const FORM_FEED_CHARACTER_CODE = 12;
const CARRIAGE_RETURN_CHARACTER_CODE = 13;

const BODY_MARKER_PATTERN =
  /\b(?:body|payload|prompt|content|transcript|message_body|request_body|response_body)\b\s*[:=]/i;
const IDENTITY_MARKER_PATTERN =
  /\b(?:org(?:anization)?|user|session|install(?:ation)?|device)[_-]?(?:id|uuid)\b\s*[:=]\s*[A-Za-z0-9._:-]{6,}/i;
const VALUE_BODY_SOURCE = String.raw`(?:[^\s"'()]|\([^\s"'()]*\)?)`;
const VALUE_DELIMITER_SOURCE = String.raw`(^|[\s"'(=])`;
const FILE_PATH_VALUE_PATTERN = new RegExp(
  `${VALUE_DELIMITER_SOURCE}(?:\\/(?!\\/)${VALUE_BODY_SOURCE}+|\\\\+${VALUE_BODY_SOURCE}*|[A-Za-z]:[\\\\/]${VALUE_BODY_SOURCE}*|~\\/${VALUE_BODY_SOURCE}*)`,
  "g"
);
const RELATIVE_PATH_VALUE_PATTERN = new RegExp(
  `${VALUE_DELIMITER_SOURCE}(?:\\.{1,2}[\\\\/]|[A-Za-z0-9._-]+[\\\\/])${VALUE_BODY_SOURCE}*`,
  "g"
);
const FILE_URL_VALUE_PATTERN = new RegExp(
  String.raw`\bfile:\/\/${VALUE_BODY_SOURCE}*`,
  "gi"
);
const URL_VALUE_PATTERN = new RegExp(
  String.raw`\b(?:[a-z][a-z0-9+.-]*:\/\/|localhost\b|127\.0\.0\.1\b)${VALUE_BODY_SOURCE}*`,
  "gi"
);
const EMAIL_VALUE_SOURCE = String.raw`(^|[^A-Za-z0-9!#$%&'*+\/=?^_{|}~.-])[A-Za-z0-9!#$%&'*+\/=?^_{|}~.-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+`;
export const EMAIL_VALUE_PATTERN = new RegExp(EMAIL_VALUE_SOURCE);
const EMAIL_VALUE_REPLACE_PATTERN = new RegExp(EMAIL_VALUE_SOURCE, "g");
const REDACTION_MARKER_PATTERN = /\[redacted(?:-[a-z]+)?\]/;

export function sanitizeDesktopException({
  error,
  origin,
  componentStack,
  bootFailureKind,
  bootFailureOutcome,
}: DesktopExceptionTelemetryInput): SanitizedDesktopExceptionAttributes {
  const normalized = normalizeUnknownExceptionReason(error);
  return sanitizeDesktopExceptionAttributes({
    type: normalized.type,
    origin,
    message: normalized.message,
    stacktrace: componentStack ?? normalized.stack,
    ...(bootFailureKind ? { bootFailureKind } : {}),
    ...(bootFailureOutcome ? { bootFailureOutcome } : {}),
  });
}

export function sanitizeDesktopExceptionAttributes({
  type,
  origin,
  message,
  stacktrace,
  bootFailureKind,
  bootFailureOutcome,
}: DesktopExceptionTelemetryAttributesInput): SanitizedDesktopExceptionAttributes {
  const safeMessage = sanitizeExceptionTextField(
    message,
    MAX_EXCEPTION_MESSAGE_LENGTH
  );
  const safeStacktrace = sanitizeExceptionTextField(
    stacktrace,
    MAX_EXCEPTION_STACKTRACE_LENGTH
  );

  return {
    [TelemetryAttribute.ExceptionType]: sanitizeExceptionType(type),
    [TelemetryAttribute.AppExceptionOrigin]: origin,
    ...(safeMessage
      ? { [TelemetryAttribute.ExceptionMessage]: safeMessage }
      : {}),
    ...(safeStacktrace
      ? { [TelemetryAttribute.ExceptionStacktrace]: safeStacktrace }
      : {}),
    ...(bootFailureKind
      ? { [TelemetryAttribute.AppBootFailureKind]: bootFailureKind }
      : {}),
    ...(bootFailureOutcome
      ? { [TelemetryAttribute.AppBootFailureOutcome]: bootFailureOutcome }
      : {}),
  };
}

export function sanitizeExceptionTextField(
  value: string | undefined,
  maxLength: number
): string | undefined {
  if (!value) {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.length > MAX_SANITIZABLE_EXCEPTION_TEXT_LENGTH) {
    return REDACTED_OVERLONG_EXCEPTION_TEXT;
  }
  const normalized = normalizeControlWhitespace(trimmed);
  if (containsUnsafeControlCharacter(normalized)) {
    return undefined;
  }
  if (containsUnparseableSensitiveText(normalized)) {
    return REDACTED_EXCEPTION_TEXT;
  }
  const redacted = redactSensitiveExceptionValues(normalized);
  return Array.from(redacted).slice(0, maxLength).join("");
}

export function normalizeUnknownExceptionReason(error: unknown): {
  type: string;
  message?: string;
  stack?: string;
} {
  if (error instanceof Error) {
    return {
      type: error.name || error.constructor.name || EMPTY_EXCEPTION_TYPE,
      ...(error.message ? { message: error.message } : {}),
      ...(error.stack ? { stack: error.stack } : {}),
    };
  }

  if (typeof error === "string") {
    return {
      type: NON_ERROR_EXCEPTION_TYPE,
      message: error,
    };
  }

  if (
    typeof error === "number" ||
    typeof error === "boolean" ||
    typeof error === "bigint"
  ) {
    return {
      type: NON_ERROR_EXCEPTION_TYPE,
      message: String(error),
    };
  }

  return {
    type: NON_ERROR_EXCEPTION_TYPE,
  };
}

function sanitizeExceptionType(value: string | undefined): string {
  const type = sanitizeExceptionTextField(value, MAX_EXCEPTION_TYPE_LENGTH);
  if (!type || REDACTION_MARKER_PATTERN.test(type)) {
    return EMPTY_EXCEPTION_TYPE;
  }
  return type;
}

function containsUnparseableSensitiveText(value: string): boolean {
  return (
    BODY_MARKER_PATTERN.test(value) ||
    IDENTITY_MARKER_PATTERN.test(value) ||
    matchesPattern(UNBOUNDED_SECRET_VALUE_PATTERN, value)
  );
}

function redactSensitiveExceptionValues(value: string): string {
  return value
    .replace(FILE_URL_VALUE_PATTERN, REDACTED_PATH_TEXT)
    .replace(URL_VALUE_PATTERN, REDACTED_URL_TEXT)
    .replace(EMAIL_VALUE_REPLACE_PATTERN, `$1${REDACTED_EMAIL_TEXT}`)
    .replace(FILE_PATH_VALUE_PATTERN, `$1${REDACTED_PATH_TEXT}`)
    .replace(RELATIVE_PATH_VALUE_PATTERN, `$1${REDACTED_PATH_TEXT}`);
}

function normalizeControlWhitespace(value: string): string {
  let normalized = "";
  let previousWasSpace = false;

  for (const character of value) {
    const code = character.charCodeAt(0);
    if (isControlWhitespaceCode(code)) {
      if (!previousWasSpace) {
        normalized += " ";
        previousWasSpace = true;
      }
      continue;
    }
    if (character === " " && previousWasSpace) {
      continue;
    }

    normalized += character;
    previousWasSpace = character === " ";
  }

  return normalized.trim();
}

function containsUnsafeControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      (code <= LAST_ASCII_CONTROL_CHARACTER_CODE &&
        !isControlWhitespaceCode(code)) ||
      code === DELETE_CONTROL_CHARACTER_CODE
    ) {
      return true;
    }
  }
  return false;
}

function isControlWhitespaceCode(code: number): boolean {
  return (
    code === HORIZONTAL_TAB_CHARACTER_CODE ||
    code === LINE_FEED_CHARACTER_CODE ||
    code === FORM_FEED_CHARACTER_CODE ||
    code === CARRIAGE_RETURN_CHARACTER_CODE
  );
}

function matchesPattern(pattern: RegExp, value: string): boolean {
  pattern.lastIndex = 0;
  return pattern.test(value);
}

export function containsSensitiveUrlValue(value: string): boolean {
  return (
    matchesPattern(FILE_URL_VALUE_PATTERN, value) ||
    matchesPattern(URL_VALUE_PATTERN, value)
  );
}

export function containsSensitivePathOrUrlValue(value: string): boolean {
  return (
    containsSensitiveUrlValue(value) ||
    matchesPattern(FILE_PATH_VALUE_PATTERN, value) ||
    matchesPattern(RELATIVE_PATH_VALUE_PATTERN, value) ||
    matchesPattern(EMAIL_VALUE_PATTERN, value)
  );
}

export function containsSensitiveSecretValue(value: string): boolean {
  return matchesPattern(SECRET_VALUE_PATTERN, value);
}

type AppTelemetryAttributeKey = keyof (typeof AppTelemetrySchema)["shape"];

export const SANITIZED_EXCEPTION_ATTRIBUTE_KEY_PRESENCE: Record<
  keyof SanitizedDesktopExceptionAttributes,
  true
> = {
  [TelemetryAttribute.ExceptionType]: true,
  [TelemetryAttribute.AppExceptionOrigin]: true,
  [TelemetryAttribute.ExceptionMessage]: true,
  [TelemetryAttribute.ExceptionStacktrace]: true,
  [TelemetryAttribute.AppBootFailureKind]: true,
  [TelemetryAttribute.AppBootFailureOutcome]: true,
} satisfies Partial<Record<AppTelemetryAttributeKey, true>>;

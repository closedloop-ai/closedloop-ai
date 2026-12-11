import { truncateUtf8 } from "@closedloop-ai/loops-api/observability/truncate-utf8";
import {
  PEM_PRIVATE_KEY_BODY_LINE_SOURCE,
  PEM_PRIVATE_KEY_FOOTER_SOURCE,
  PEM_PRIVATE_KEY_HEADER_SOURCE,
  SECRET_VALUE_REPLACE_PATTERN,
} from "@closedloop-ai/loops-api/secret-value-pattern";
import type { z } from "zod";
import { HistoricalParseWorkerLimits } from "./historical-parse-worker-limits-and-clamping.js";

const MAX_LONG_TEXT_LENGTH = HistoricalParseWorkerLimits.maxLongTextLength;
const MAX_WORKER_STDERR_PREVIEW_BYTES =
  HistoricalParseWorkerLimits.maxWorkerStderrPreviewBytes;
const MAX_WORKER_STDERR_CARRY_BYTES =
  HistoricalParseWorkerLimits.maxWorkerStderrCarryBytes;
const LINE_FEED_BYTE = 0x0a;
const TRUNCATED_STDERR_PREVIEW_SUFFIX = "...";
const REDACTED_PATH_SEGMENT = "[redacted-path]";
const REDACTED_SECRET_SEGMENT = "[redacted-secret]";
const REDACTED_TOKEN_SEGMENT = "[redacted-token]";
const MAX_RESPONSE_ISSUE_COUNT = 5;
const MAX_RESPONSE_ISSUE_TEXT_LENGTH = 160;
const MAX_RESPONSE_ISSUE_UNION_DEPTH = 4;
// biome-ignore lint/complexity/useRegexLiterals: Control characters are clearer via escaped raw text here.
const ANSI_ESCAPE_RE = new RegExp(
  String.raw`[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]`,
  "g"
);
// biome-ignore lint/complexity/useRegexLiterals: Control characters are clearer via escaped raw text here.
const CONTROL_CHARACTERS_RE = new RegExp(
  String.raw`[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]`,
  "g"
);
const LINE_BREAKS_RE = /\r\n?|\n/g;
const REPEATED_WHITESPACE_RE = /\s{2,}/g;
const FILE_URL_ABSOLUTE_PATH_RE =
  /\bfile:\/\/\/(?:[^\s"'`<>:]+\/)*([^\s"'`<>:]+)/g;
const POSIX_ABSOLUTE_PATH_RE =
  /(^|[\s"'`(=])\/(?:[^\s"'`<>:]+\/)*([^\s"'`<>:]+)(?=$|[\s"'`<>)]|:\d)/g;
const WINDOWS_ABSOLUTE_PATH_RE =
  /\b[A-Za-z]:\\(?:[^\s"'`<>:]+\\)*([^\s"'`<>:]+)/g;
const AWS_ACCESS_KEY_RE = /\b(?:AKIA|ASIA|AROA)[A-Z0-9]{16}\b/g;
const SECRET_ASSIGNMENT_RE =
  /\b([A-Z0-9_]*(?:TOKEN|SECRET|KEY|PASSWORD|AUTH|CREDENTIAL)[A-Z0-9_]*|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret|token)\s*[:=]\s*["']?(?:(?:bearer|basic)\s+)?[^,\s"'`&]+/gi;
const PEM_PRIVATE_KEY_ARMOR_RE = new RegExp(
  `(${PEM_PRIVATE_KEY_HEADER_SOURCE})|${PEM_PRIVATE_KEY_FOOTER_SOURCE}`,
  "gi"
);
const PEM_CONTINUATION_CONTEXT = "-----BEGIN PRIVATE KEY-----\n";
const PEM_BODY_LINE_RE = new RegExp(
  `^(?:${PEM_PRIVATE_KEY_BODY_LINE_SOURCE})$`
);
const NODE_SQLITE_EXPERIMENTAL_WARNING_RE =
  /^\(node:\d+\) ExperimentalWarning: SQLite is an experimental feature and might change at any time$/;
const NODE_TRACE_WARNINGS_HINT_RE =
  /^\(Use `?Electron Helper --trace-warnings \.\.\.`? to show where the warning was created\)$/;

export function boundedDiagnosticText(text: string): string {
  const sanitized = sanitizeHistoricalWorkerDiagnosticText(text);
  if (Buffer.byteLength(sanitized, "utf8") <= MAX_LONG_TEXT_LENGTH) {
    return sanitized;
  }
  return truncateUtf8(sanitized, MAX_LONG_TEXT_LENGTH);
}

export function summarizeHistoricalWorkerResponseIssues(
  error: z.ZodError
): string {
  const flatIssues = flattenZodIssues(error.issues);
  const issues = flatIssues.slice(0, MAX_RESPONSE_ISSUE_COUNT).map((issue) => {
    const path = issue.path.map(String).join(".") || "<root>";
    const message = truncateResponseIssueText(issue.message);
    return `${path}:${issue.code}:${message}`;
  });
  const suffix =
    flatIssues.length > MAX_RESPONSE_ISSUE_COUNT
      ? `; +${flatIssues.length - MAX_RESPONSE_ISSUE_COUNT} more`
      : "";
  return `${issues.join("; ")}${suffix}`;
}

function truncateResponseIssueText(message: string): string {
  if (message.length <= MAX_RESPONSE_ISSUE_TEXT_LENGTH) {
    return message;
  }
  return `${message.slice(0, MAX_RESPONSE_ISSUE_TEXT_LENGTH)}...`;
}

function flattenZodIssues(issues: z.ZodIssue[], depth = 0): z.ZodIssue[] {
  const flattened: z.ZodIssue[] = [];
  for (const issue of issues) {
    if (issue.code === "invalid_union") {
      if (depth >= MAX_RESPONSE_ISSUE_UNION_DEPTH) {
        flattened.push(issue);
        continue;
      }
      let nestedIssueCount = 0;
      for (const nested of issue.errors) {
        const nestedIssues = flattenZodIssues(nested, depth + 1);
        nestedIssueCount += nestedIssues.length;
        flattened.push(...nestedIssues);
      }
      if (nestedIssueCount === 0) {
        flattened.push(issue);
      }
      continue;
    }
    flattened.push(issue);
  }
  return flattened;
}

function summarizeHistoricalWorkerStderrRun(
  text: string,
  byteLength: number,
  pemBlockOpen: boolean
): string | null {
  if (isIgnorableHistoricalWorkerStderr(text)) {
    return null;
  }
  const preview = summarizeHistoricalWorkerStderrPreview(
    pemBlockOpen ? `${PEM_CONTINUATION_CONTEXT}${text}` : text
  );
  return `historical parse worker stderr (${byteLength} bytes): ${preview}`;
}

function isPemBlockOpenAfter(text: string, wasOpen: boolean): boolean {
  const armor = [...text.matchAll(PEM_PRIVATE_KEY_ARMOR_RE)].at(-1);
  if (armor === undefined) {
    return wasOpen && isPemBodyRun(runLines(text));
  }
  if (armor[1] === undefined) {
    return false;
  }
  const afterHeader = text.slice(armor.index + armor[0].length);
  return isPemBodyRun(runLines(afterHeader).slice(1));
}

function runLines(text: string): string[] {
  const lines = text.split(LINE_BREAKS_RE);
  if (lines.at(-1) === "") {
    lines.pop();
  }
  return lines;
}

function isPemBodyRun(lines: readonly string[]): boolean {
  return lines.every((line) => PEM_BODY_LINE_RE.test(line));
}

function startsPemBody(text: string): boolean {
  const first = runLines(text).at(0);
  return first !== undefined && PEM_BODY_LINE_RE.test(first);
}

export type HistoricalWorkerStderrSummarizer = {
  push(chunk: Buffer): string | null;
  flush(): string | null;
};

export function createHistoricalWorkerStderrSummarizer(): HistoricalWorkerStderrSummarizer {
  let carry: Buffer = Buffer.alloc(0);
  let pemBlockOpen = false;

  function summarizeRun(run: Buffer): string | null {
    const text = stripHistoricalWorkerStderrControlBytes(run.toString("utf8"));
    const summary = summarizeHistoricalWorkerStderrRun(
      text,
      run.byteLength,
      pemBlockOpen && startsPemBody(text)
    );
    if (summary !== null) {
      pemBlockOpen = isPemBlockOpenAfter(text, pemBlockOpen);
    }
    return summary;
  }

  return {
    push(chunk: Buffer): string | null {
      const buffered =
        carry.byteLength === 0 ? chunk : Buffer.concat([carry, chunk]);
      const lastBreak = buffered.lastIndexOf(LINE_FEED_BYTE);
      const remainder = buffered.subarray(lastBreak + 1);
      if (remainder.byteLength > MAX_WORKER_STDERR_CARRY_BYTES) {
        carry = Buffer.alloc(0);
        return summarizeRun(buffered);
      }
      if (lastBreak === -1) {
        carry = buffered === chunk ? Buffer.from(chunk) : buffered;
        return null;
      }
      carry = Buffer.from(remainder);
      return summarizeRun(buffered.subarray(0, lastBreak + 1));
    },
    flush(): string | null {
      if (carry.byteLength === 0) {
        return null;
      }
      const pending = carry;
      carry = Buffer.alloc(0);
      return summarizeRun(pending);
    },
  };
}

function summarizeHistoricalWorkerStderrPreview(text: string): string {
  const sanitized = sanitizeHistoricalWorkerDiagnosticText(text);
  const preview =
    Buffer.byteLength(sanitized, "utf8") <= MAX_WORKER_STDERR_PREVIEW_BYTES
      ? sanitized
      : `${truncateUtf8(
          sanitized,
          MAX_WORKER_STDERR_PREVIEW_BYTES -
            Buffer.byteLength(TRUNCATED_STDERR_PREVIEW_SUFFIX, "utf8")
        )}${TRUNCATED_STDERR_PREVIEW_SUFFIX}`;
  return preview || "<empty>";
}

function sanitizeHistoricalWorkerDiagnosticText(text: string): string {
  const stripped = stripHistoricalWorkerStderrControlBytes(text).replaceAll(
    LINE_BREAKS_RE,
    "\n"
  );
  return redactHistoricalWorkerStderrPaths(
    redactHistoricalWorkerStderrSecretAssignments(
      collapseHistoricalWorkerStderrWhitespace(
        redactHistoricalWorkerStderrSecretValues(stripped)
      )
    )
  );
}

function stripHistoricalWorkerStderrControlBytes(text: string): string {
  return text
    .replaceAll(ANSI_ESCAPE_RE, "")
    .replaceAll(CONTROL_CHARACTERS_RE, "");
}

function collapseHistoricalWorkerStderrWhitespace(text: string): string {
  return text
    .replaceAll(LINE_BREAKS_RE, " | ")
    .replaceAll(REPEATED_WHITESPACE_RE, " ")
    .trim();
}

function isIgnorableHistoricalWorkerStderr(text: string): boolean {
  const lines = stripHistoricalWorkerStderrControlBytes(text)
    .split(LINE_BREAKS_RE)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return (
    lines.length > 0 &&
    lines.every(
      (line) =>
        NODE_SQLITE_EXPERIMENTAL_WARNING_RE.test(line) ||
        NODE_TRACE_WARNINGS_HINT_RE.test(line)
    )
  );
}

function redactHistoricalWorkerStderrSecretValues(text: string): string {
  return text
    .replaceAll(SECRET_VALUE_REPLACE_PATTERN, REDACTED_TOKEN_SEGMENT)
    .replaceAll(AWS_ACCESS_KEY_RE, REDACTED_TOKEN_SEGMENT);
}

function redactHistoricalWorkerStderrSecretAssignments(text: string): string {
  return text.replaceAll(SECRET_ASSIGNMENT_RE, `$1=${REDACTED_SECRET_SEGMENT}`);
}

function redactHistoricalWorkerStderrPaths(text: string): string {
  return text
    .replaceAll(
      FILE_URL_ABSOLUTE_PATH_RE,
      `file:///${REDACTED_PATH_SEGMENT}/$1`
    )
    .replaceAll(POSIX_ABSOLUTE_PATH_RE, `$1${REDACTED_PATH_SEGMENT}/$2`)
    .replaceAll(WINDOWS_ABSOLUTE_PATH_RE, `${REDACTED_PATH_SEGMENT}\\$1`);
}

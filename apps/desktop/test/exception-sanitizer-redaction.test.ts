import assert from "node:assert/strict";
import { AppExceptionOrigin } from "@closedloop-ai/telemetry-contract/app-exception-origin";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { test } from "vitest";
import {
  EMAIL_VALUE_PATTERN,
  sanitizeDesktopExceptionAttributes,
  sanitizeExceptionTextField,
} from "../src/shared/exception-sanitizer.js";

const REDACTED_PATH = "[redacted-path]";
const REDACTED_URL = "[redacted-url]";
const REDACTED_EMAIL = "[redacted-email]";
const TEXT_FIELD_MAX = 8192;
const REDACTED_OVERLONG = "[redacted-overlong]";
const SANITIZABLE_MAX = TEXT_FIELD_MAX * 8;
const ANY_REDACTION_MARKER = /\[redacted/;

function emittedMessage(message: string): string | undefined {
  return sanitizeDesktopExceptionAttributes({
    type: "Error",
    origin: AppExceptionOrigin.Main,
    message,
  })[TelemetryAttribute.ExceptionMessage];
}

test("an email address is replaced in place (ISS-6228)", () => {
  const cases: [string, string][] = [
    [
      "Cloud rejected hello for perrin@acme.com",
      `Cloud rejected hello for ${REDACTED_EMAIL}`,
    ],
    [
      "invite failed: a.b+tag@sub.example.co.uk",
      "invite failed: [redacted-email]",
    ],
    [
      "seat conflict between one@a.test and two@b.test",
      `seat conflict between ${REDACTED_EMAIL} and ${REDACTED_EMAIL}`,
    ],
  ];

  for (const [message, expected] of cases) {
    assert.equal(
      emittedMessage(message),
      expected,
      `an email must not reach telemetry: ${message}`
    );
  }
});

test("a file:// stack frame is redacted in both its forms (ISS-6229)", () => {
  const cases: [string, string][] = [
    [
      "at start (file:///Users/name/Closedloop.app/Contents/main.js:12:9)",
      `at start (${REDACTED_PATH})`,
    ],
    [
      "at file:///Users/name/Closedloop.app/Contents/main.js:12:9",
      `at ${REDACTED_PATH}`,
    ],
    [
      "at load (file:///C:/Users/name/AppData/main.js:1:1)",
      `at load (${REDACTED_PATH})`,
    ],
  ];

  for (const [stacktrace, expected] of cases) {
    assert.equal(
      sanitizeDesktopExceptionAttributes({
        type: "Error",
        origin: AppExceptionOrigin.Main,
        stacktrace,
      })[TelemetryAttribute.ExceptionStacktrace],
      expected,
      `a file:// frame must not reach telemetry: ${stacktrace}`
    );
  }
});

test("a parenthesised path is redacted on both platforms (ISS-6229)", () => {
  const cases: [string, string][] = [
    ["at fn (/Users/alice/app/main.js:1:1)", `at fn (${REDACTED_PATH})`],
    [
      String.raw`at fn (C:\Users\alice\app\main.js:1:1)`,
      `at fn (${REDACTED_PATH})`,
    ],
    ["at fn (~/app/main.js:1:1)", `at fn (${REDACTED_PATH})`],
    ["at fn (./relative/main.js:1:1)", `at fn (${REDACTED_PATH})`],
    [
      "boot failed at fn /Users/alice/app/main.js:1:1",
      `boot failed at fn ${REDACTED_PATH}`,
    ],
  ];

  for (const [message, expected] of cases) {
    assert.equal(
      emittedMessage(message),
      expected,
      `a path must not reach telemetry: ${message}`
    );
  }
});

test("a network URL keeps its own marker, distinct from a path", () => {
  const cases: [string, string][] = [
    [
      "failed calling http://localhost:4318/v1/traces",
      `failed calling ${REDACTED_URL}`,
    ],
    ["https://example.test/path failed", `${REDACTED_URL} failed`],
    ["relay at 127.0.0.1:3020 refused", `relay at ${REDACTED_URL} refused`],
    ["open closedloop://session/abc failed", `open ${REDACTED_URL} failed`],
  ];

  for (const [message, expected] of cases) {
    assert.equal(emittedMessage(message), expected, `URL leak: ${message}`);
  }
});

test("a credentialed URL keeps the frame, like every other bounded value (ISS-6993)", () => {
  const message =
    "connect ECONNREFUSED postgres://svc_user:hunter2pw@db.internal:5432/app";
  const emitted = emittedMessage(message);

  assert.equal(emitted, `connect ECONNREFUSED ${REDACTED_URL}`);
  assert.ok(
    !emitted.includes("hunter2pw"),
    "the credential must not survive on this sink"
  );
  assert.ok(
    emitted.startsWith("connect ECONNREFUSED "),
    `a bounded value must keep its surrounding text, got: ${emitted}`
  );
});

test("a credentialed URL is scrubbed at every host shape, not just a dotted one (ISS-7086)", () => {
  const cases: string[] = [
    "connect ECONNREFUSED redis://:hunter2pw@localhost:6379",
    "connect ECONNREFUSED postgres://user:hunter2pw@db",
    "connect ECONNREFUSED postgres://svc_user:hunter2pw@db.internal:5432/app",
    "connect ECONNREFUSED redis://:hunter2pw@127.0.0.1:6379",
    "connect ECONNREFUSED redis://:hunter2pw@[::1]:6379",
  ];

  for (const message of cases) {
    const emitted = emittedMessage(message);
    assert.ok(emitted, `the message field must survive: ${message}`);
    assert.ok(
      !emitted.includes("hunter2pw"),
      `the credential must not survive on this sink: ${message}`
    );
    assert.equal(
      emitted,
      `connect ECONNREFUSED ${REDACTED_URL}`,
      `a bounded value must keep its surrounding text: ${message}`
    );
  }
});

test("a PEM private key still blanks the whole field, being unbounded (ISS-6993)", () => {
  assert.equal(
    emittedMessage(
      "boot failed -----BEGIN RSA PRIVATE KEY----- MIIBOgIBAAJBAKj34GkxFhD9 -----END RSA PRIVATE KEY-----"
    ),
    "[redacted]"
  );
});

test("a multi-frame stack keeps its structure while every location goes", () => {
  const stacktrace = [
    "Error: boot failed",
    "at start (file:///Users/name/app/main.js:12:9)",
    "at boot (/Users/name/app/boot.js:3:1)",
    "at run (node:internal/main:1:1)",
  ].join("\n");

  assert.equal(
    sanitizeDesktopExceptionAttributes({
      type: "Error",
      origin: AppExceptionOrigin.Main,
      stacktrace,
    })[TelemetryAttribute.ExceptionStacktrace],
    `Error: boot failed at start (${REDACTED_PATH}) at boot (${REDACTED_PATH}) at run (node:internal/main:1:1)`,
    "frame order and function names survive; only the locations are replaced"
  );
});

test("a node: builtin frame is kept — it carries no install path", () => {
  assert.equal(
    emittedMessage("failed in node:internal/modules/esm/loader"),
    "failed in node:internal/modules/esm/loader"
  );
});

test("clean text passes through byte-identical, with no marker emitted", () => {
  const clean = [
    "render failed",
    "in RendererBoundary",
    "Cannot read properties of undefined (reading 'session')",
    "at RendererBoundary",
    "Maximum update depth exceeded",
    "boot failed after 3 attempts",
  ];

  for (const message of clean) {
    const emitted = sanitizeExceptionTextField(message, TEXT_FIELD_MAX);
    assert.equal(
      emitted,
      message,
      `clean text must survive unchanged: ${message}`
    );
    assert.equal(
      ANY_REDACTION_MARKER.test(emitted ?? ""),
      false,
      `no marker may be emitted without a match: ${message}`
    );
  }
});

test("a path adjacent to key/value punctuation is redacted (ISS-6229)", () => {
  const cases: [string, string][] = [
    ["cwd=/Users/alice/private", `cwd=${REDACTED_PATH}`],
    ["file=relative/private.txt", `file=${REDACTED_PATH}`],
    [String.raw`drive=C:\Users\alice\private`, `drive=${REDACTED_PATH}`],
    ["home=~/private/keys", `home=${REDACTED_PATH}`],
    [
      "spawn failed cwd=/Users/alice/w err=2",
      `spawn failed cwd=${REDACTED_PATH} err=2`,
    ],
  ];

  for (const [message, expected] of cases) {
    assert.equal(
      emittedMessage(message),
      expected,
      `a path beside punctuation must not reach telemetry: ${message}`
    );
  }
});

test("a parenthesis INSIDE a path does not end the value (ISS-6229)", () => {
  const cases: [string, string][] = [
    ["file:///Users/alice/Acme(Client)/secret.js", REDACTED_PATH],
    [
      "at fn (/Users/alice/Acme(Client)/secret.js:1:2)",
      `at fn (${REDACTED_PATH})`,
    ],
    ["/Users/alice/Acme(Client)(Other)/secret.js", REDACTED_PATH],
    ["/Users/alice/Acme(Client/secret.js", REDACTED_PATH],
  ];

  for (const [message, expected] of cases) {
    const emitted = emittedMessage(message);
    assert.equal(
      emitted,
      expected,
      `a path's tail must not survive its own marker: ${message}`
    );
    assert.equal(
      (emitted ?? "").includes("Client"),
      false,
      `no path segment may sit beside the marker: ${message}`
    );
  }
});

test("an apostrophe local part is redacted whole (ISS-6228)", () => {
  const cases: [string, string][] = [
    ["department'alice@example.com", REDACTED_EMAIL],
    ["o'brien@example.com bounced", `${REDACTED_EMAIL} bounced`],
    ["notify d'arcy.o'neill@sub.example.co.uk", `notify ${REDACTED_EMAIL}`],
    ["!#$%&'*+/=?^_{|}~test@example.com", REDACTED_EMAIL],
  ];

  for (const [message, expected] of cases) {
    const emitted = emittedMessage(message);
    assert.equal(
      emitted,
      expected,
      `the whole address must go, not just its tail: ${message}`
    );
    assert.equal(
      (emitted ?? "").includes("'"),
      false,
      `no local-part fragment may survive: ${message}`
    );
  }
});

test("the email pattern can start a match at only one offset per run", () => {
  const runLength = 64;
  const subject = `${"a".repeat(runLength)}@example.com`;
  const stickyEmail = new RegExp(EMAIL_VALUE_PATTERN.source, "y");

  const startOffsets: number[] = [];
  for (let offset = 0; offset < runLength; offset += 1) {
    stickyEmail.lastIndex = offset;
    if (stickyEmail.test(subject)) {
      startOffsets.push(offset);
    }
  }

  assert.deepEqual(
    startOffsets,
    [0],
    "only the offset at the head of the run may begin a match"
  );

  const missed = "a".repeat(4096);
  assert.equal(sanitizeExceptionTextField(missed, TEXT_FIELD_MAX), missed);
});

test("a redacted value can never be promoted to the type tag", () => {
  for (const type of [
    "/Users/someone/app/Boom",
    "file:///Users/someone/app/Boom",
    "perrin@acme.com",
  ]) {
    assert.equal(
      sanitizeDesktopExceptionAttributes({
        type,
        origin: AppExceptionOrigin.Main,
      })[TelemetryAttribute.ExceptionType],
      "UnknownException",
      `a redacted type must not be emitted as a marker: ${type}`
    );
  }
});

test("an overlong field is redacted whole, before any scanning pass (ISS-6330)", () => {
  const overlong = `boom ${"a".repeat(SANITIZABLE_MAX + 1)}`;

  assert.equal(
    sanitizeExceptionTextField(overlong, TEXT_FIELD_MAX),
    REDACTED_OVERLONG
  );
});

test("the overlong path wins over the marker path, proving it runs first", () => {
  const overlongSecret = `sk_live_${"b".repeat(SANITIZABLE_MAX)} request_body: hunter2`;

  assert.equal(
    sanitizeExceptionTextField(overlongSecret, TEXT_FIELD_MAX),
    REDACTED_OVERLONG
  );
});

test("an overlong field leaks no prefix of what it carried", () => {
  const secret = "sk_live_0123456789abcdef";
  const email = "alice.smith@example.com";
  const emitted = sanitizeExceptionTextField(
    `${secret} ${email} /Users/alice.smith/private ${"c".repeat(SANITIZABLE_MAX)}`,
    TEXT_FIELD_MAX
  );

  assert.equal(emitted, REDACTED_OVERLONG);
  assert.ok(!emitted?.includes("sk_live"), "secret prefix survived");
  assert.ok(!emitted?.includes("alice.smith"), "identity prefix survived");
});

test("a field just under the ceiling is still scanned normally", () => {
  const filler = "at frame (relative/app.js:1:1) ".repeat(100);
  const emitted = sanitizeExceptionTextField(
    `boom for alice.smith@example.com ${filler}`,
    TEXT_FIELD_MAX
  );

  assert.ok(emitted?.startsWith("boom for [redacted-email]"), emitted);
  assert.ok(!emitted?.includes(REDACTED_OVERLONG), emitted);
});

test("an overlong field of pure whitespace yields no marker at all", () => {
  assert.equal(
    sanitizeExceptionTextField(" ".repeat(SANITIZABLE_MAX + 1), TEXT_FIELD_MAX),
    undefined
  );
});

test("an overlong type tag collapses to the placeholder", () => {
  assert.equal(
    sanitizeDesktopExceptionAttributes({
      type: "T".repeat(SANITIZABLE_MAX + 1),
      origin: AppExceptionOrigin.Main,
    })[TelemetryAttribute.ExceptionType],
    "UnknownException"
  );
});

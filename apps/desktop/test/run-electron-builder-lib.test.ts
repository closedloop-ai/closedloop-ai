import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  closeSync,
  constants,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "vitest";
import {
  classifyMacSigningEnv,
  classifyRetryableMacSigningFailure,
  MacSigningMode,
  macSigningFailureMessage,
  REQUIRED_MAC_SIGNING_ENV_VARS,
} from "../scripts/run-electron-builder-lib.mjs";
import {
  accessedProperties,
  calledIdentifiers,
  declaredFunctionNames,
  methodsCalledOn,
  namedImportsFrom,
  parseDesktopScript,
} from "./helpers/entrypoint-wiring.js";

const LIB_MODULE = "./run-electron-builder-lib.mjs";
const ENTRYPOINT = "run-electron-builder.mjs";
const REAL_SCRIPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "scripts"
);
const UNSAFE_STAGE_ID_CHARS = /[^A-Za-z0-9_-]/g;

const SIGNING_VAR_VALUES: Record<string, string> = {
  CSC_LINK: "base64-certificate",
  CSC_KEY_PASSWORD: "hunter2",
  APPLE_ID: "release@closedloop.ai",
  APPLE_APP_SPECIFIC_PASSWORD: "abcd-efgh-ijkl-mnop",
  APPLE_TEAM_ID: "TEAM123456",
};

function envWith(names: readonly string[]): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const name of names) {
    env[name] = SIGNING_VAR_VALUES[name];
  }
  return env;
}

function everyConfiguredSubset(): string[][] {
  let subsets: string[][] = [[]];
  for (const name of REQUIRED_MAC_SIGNING_ENV_VARS) {
    subsets = subsets.flatMap((subset) => [subset, [...subset, name]]);
  }
  return subsets;
}

describe("ISS-5303: run-electron-builder classifies the Apple signing secrets", () => {
  test("all five present and non-empty is the release signing path", () => {
    const classification = classifyMacSigningEnv(
      envWith(REQUIRED_MAC_SIGNING_ENV_VARS)
    );

    assert.equal(classification.mode, MacSigningMode.Signed);
    assert.deepEqual(classification.emptyDefined, []);
    assert.deepEqual(classification.absent, []);
    assert.deepEqual(classification.configured, [
      ...REQUIRED_MAC_SIGNING_ENV_VARS,
    ]);
  });

  test("none of the five defined is the local ad-hoc build path", () => {
    const classification = classifyMacSigningEnv({
      PATH: "/usr/bin",
      HOME: "/home/dev",
    });

    assert.equal(classification.mode, MacSigningMode.Unsigned);
    assert.deepEqual(classification.emptyDefined, []);
    assert.deepEqual(classification.absent, [...REQUIRED_MAC_SIGNING_ENV_VARS]);
  });

  test("ignores env vars that are not part of the signing contract", () => {
    const classification = classifyMacSigningEnv({
      ...envWith(REQUIRED_MAC_SIGNING_ENV_VARS),
      NOTARIZE: "",
      CSC_IDENTITY_AUTO_DISCOVERY: "",
    });

    assert.equal(classification.mode, MacSigningMode.Signed);
    assert.deepEqual(classification.emptyDefined, []);
  });
});

describe("ISS-5303: a partially configured environment is never signable", () => {
  for (const missing of REQUIRED_MAC_SIGNING_ENV_VARS) {
    test(`${missing} entirely absent, the other four set`, () => {
      const classification = classifyMacSigningEnv(
        envWith(REQUIRED_MAC_SIGNING_ENV_VARS.filter((n) => n !== missing))
      );

      assert.notEqual(classification.mode, MacSigningMode.Signed);
      assert.equal(classification.mode, MacSigningMode.Partial);
      assert.deepEqual(classification.absent, [missing]);
      assert.deepEqual(classification.emptyDefined, []);
    });

    test(`${missing} defined but empty, the other four set`, () => {
      const classification = classifyMacSigningEnv({
        ...envWith(REQUIRED_MAC_SIGNING_ENV_VARS),
        [missing]: "",
      });

      assert.notEqual(classification.mode, MacSigningMode.Signed);
      assert.equal(classification.mode, MacSigningMode.Misconfigured);
      assert.deepEqual(classification.emptyDefined, [missing]);
    });

    test(`${missing} defined as whitespace, the other four set`, () => {
      const classification = classifyMacSigningEnv({
        ...envWith(REQUIRED_MAC_SIGNING_ENV_VARS),
        [missing]: "  \n\t ",
      });

      assert.equal(classification.mode, MacSigningMode.Misconfigured);
      assert.deepEqual(classification.emptyDefined, [missing]);
    });
  }

  test("a key present with an undefined value counts as defined-but-empty", () => {
    const classification = classifyMacSigningEnv({
      ...envWith(REQUIRED_MAC_SIGNING_ENV_VARS),
      APPLE_TEAM_ID: undefined,
    });

    assert.equal(classification.mode, MacSigningMode.Misconfigured);
    assert.deepEqual(classification.emptyDefined, ["APPLE_TEAM_ID"]);
  });

  test("an empty-defined var outranks absent siblings", () => {
    const classification = classifyMacSigningEnv({ CSC_LINK: "" });

    assert.equal(classification.mode, MacSigningMode.Misconfigured);
    assert.deepEqual(classification.emptyDefined, ["CSC_LINK"]);
    assert.equal(classification.absent.length, 4);
  });

  test("`signed` is reachable ONLY from a fully configured environment", () => {
    let signedSubsets = 0;

    for (const configured of everyConfiguredSubset()) {
      const { mode } = classifyMacSigningEnv(envWith(configured));
      const isComplete =
        configured.length === REQUIRED_MAC_SIGNING_ENV_VARS.length;

      assert.equal(
        mode === MacSigningMode.Signed,
        isComplete,
        `configured=[${configured.join(",")}] classified as ${mode}`
      );
      if (mode === MacSigningMode.Signed) {
        signedSubsets += 1;
      }
    }

    assert.equal(signedSubsets, 1);
  });

  test("does not mutate the environment it classifies", () => {
    const env = envWith(REQUIRED_MAC_SIGNING_ENV_VARS);
    const before = { ...env };

    classifyMacSigningEnv(env);

    assert.deepEqual(env, before);
  });
});

describe("ISS-5303: the refusal message", () => {
  test("names every offending var and both remedies", () => {
    const message = macSigningFailureMessage(["CSC_LINK", "APPLE_TEAM_ID"]);

    assert.ok(message.startsWith("macOS signing/notarization env var(s)"));
    assert.ok(message.includes("CSC_LINK, APPLE_TEAM_ID"));
    assert.ok(message.includes("org secrets"));
    assert.ok(message.includes("unset CSC_LINK/CSC_KEY_PASSWORD entirely"));
  });

  test("carries the exact vars the classifier reported", () => {
    const { emptyDefined } = classifyMacSigningEnv({
      ...envWith(REQUIRED_MAC_SIGNING_ENV_VARS),
      APPLE_ID: "",
      APPLE_APP_SPECIFIC_PASSWORD: "",
    });

    assert.ok(
      macSigningFailureMessage(emptyDefined).includes(
        "APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD"
      )
    );
  });
});

describe("ISS-5303: the required-secret set is the contract", () => {
  test("is exactly the five vars the release workflow sets together", () => {
    assert.deepEqual(
      [...REQUIRED_MAC_SIGNING_ENV_VARS],
      [
        "CSC_LINK",
        "CSC_KEY_PASSWORD",
        "APPLE_ID",
        "APPLE_APP_SPECIFIC_PASSWORD",
        "APPLE_TEAM_ID",
      ]
    );
  });
});

describe("ISS-5303: run-electron-builder.mjs is wired to the lib", () => {
  test("imports exactly the three symbols the lib exports for it", () => {
    const entrypoint = parseDesktopScript(ENTRYPOINT);

    assert.deepEqual(namedImportsFrom(entrypoint, LIB_MODULE), [
      "MacSigningMode",
      "classifyMacSigningEnv",
      "classifyRetryableMacSigningFailure",
      "macSigningFailureMessage",
    ]);
  });

  test("the imported names are the ones the lib actually exports", () => {
    const imported = namedImportsFrom(
      parseDesktopScript(ENTRYPOINT),
      LIB_MODULE
    );
    const exported: Record<string, unknown> = {
      MacSigningMode,
      classifyMacSigningEnv,
      classifyRetryableMacSigningFailure,
      macSigningFailureMessage,
    };

    for (const name of imported) {
      assert.notEqual(
        exported[name],
        undefined,
        `${ENTRYPOINT} imports ${name}, which the lib does not export`
      );
    }
  });

  test("keeps no local copy of the classification", () => {
    const declared = declaredFunctionNames(parseDesktopScript(ENTRYPOINT));

    assert.deepEqual(
      declared.filter(
        (name) =>
          name === "classifyMacSigningEnv" ||
          name === "macSigningFailureMessage"
      ),
      []
    );
  });

  test("still classifies the env and still renders the refusal", () => {
    const called = calledIdentifiers(parseDesktopScript(ENTRYPOINT));

    assert.equal(called.includes("classifyMacSigningEnv"), true);
    assert.equal(called.includes("macSigningFailureMessage"), true);
    assert.equal(called.includes("classifyRetryableMacSigningFailure"), true);
  });

  test("refuses on Misconfigured and on nothing else", () => {
    const memberName = "Misconfigured";
    assert.equal(MacSigningMode[memberName], MacSigningMode.Misconfigured);
    assert.deepEqual(
      accessedProperties(parseDesktopScript(ENTRYPOINT), "MacSigningMode"),
      [memberName]
    );
  });
});

const OBSERVED_TIMESTAMP_FAILURE = [
  "  ⨯ Command failed: codesign --sign Developer ID Application: ClosedLoop.ai, Inc. (***) --force --timestamp --options runtime locale.pak",
  "locale.pak: replacing existing signature",
  "locale.pak: A timestamp was expected but was not found.",
].join("\n");

const ISS_9161_KEYCHAIN_FAILURE =
  "security: SecKeychainUnlock: The user name or passphrase you entered is not correct.";

const NON_RETRYABLE_SIGNING_FAILURES: Record<string, string> = {
  "no identity": "  ⨯ No identity found for signing",
  "identity missing from keychain":
    "The specified item could not be found in the keychain.",
  "revoked certificate": "CSSMERR_TP_CERT_REVOKED",
  "entitlement mismatch":
    "Invalid Entitlements: the entitlements are not valid for this identity",
  "unsigned nested code": "code object is not signed at all",
  "ISS-9161 keychain import": ISS_9161_KEYCHAIN_FAILURE,
};

const TIMESTAMP_AUTHORITY = "Apple timestamp authority";
const RETRY_ANNOTATION = "::warning title=Desktop signing retried::";

const ENTRYPOINT_CHAIN = [
  ENTRYPOINT,
  "run-electron-builder-lib.mjs",
  "packaging-stage-path.mjs",
];

const STUB_ELECTRON_BUILDER = `#!/bin/sh
attempt=$(( $(cat "$STUB_ATTEMPT_FILE") + 1 ))
printf '%s' "$attempt" > "$STUB_ATTEMPT_FILE"
if [ "$attempt" -le "$STUB_FAILING_ATTEMPTS" ]; then
  i=0
  while [ "$i" -lt "$STUB_NOISE_LINES" ]; do
    printf '  • packaging       platform=darwin arch=universal electron=43.0.0\\n' >&2
    i=$(( i + 1 ))
  done
  if [ -n "$STUB_CONGESTED_FAILURE_STREAM" ]; then
    # Establish the reader BEFORE printf can wake the parent's release writer.
    exec 3<> "$STUB_RELEASE_FIFO" || exit 97
  fi
  if [ "$STUB_CONGESTED_FAILURE_STREAM" = "stdout" ]; then
    printf '%s\\n' "$STUB_FAILURE_OUTPUT"
    read -r release <&3 || exit 97
    head -c "$STUB_FLOOD_BYTES" /dev/zero | tr '\\0' 'x' >&2
  elif [ "$STUB_CONGESTED_FAILURE_STREAM" = "stderr" ]; then
    printf '%s\\n' "$STUB_FAILURE_OUTPUT" >&2
    read -r release <&3 || exit 97
    head -c "$STUB_FLOOD_BYTES" /dev/zero | tr '\\0' 'x'
  else
    if [ "$STUB_FLOOD_BYTES" -gt 0 ]; then
      head -c "$STUB_FLOOD_BYTES" /dev/zero | tr '\\0' 'x'
    fi
    printf '%s\\n' "$STUB_FAILURE_OUTPUT" >&2
  fi
  if [ -n "$STUB_TERMINATE_SIGNAL" ]; then
    kill -"$STUB_TERMINATE_SIGNAL" $$
  fi
  exit 1
fi
printf 'packaged\\n'
exit 0
`;

const STUB_SUCCESS_STDOUT = "packaged\n";
const DRIVE_MAX_BUFFER_BYTES = 16 * 1024 * 1024;

type DriveOutcome = {
  attempts: number;
  status: number | null;
  output: string;
  stdoutBytes: number;
  stderrBytes: number;
};

type DriveOptions = {
  noiseLines?: number;
  floodBytes?: number;
  terminateSignal?: string;
  congestedFailureStream?: "stdout" | "stderr";
  releaseFifo?: string;
};

function driveEntrypointCopy(
  failureOutput: string,
  failingAttempts: number,
  options: DriveOptions = {}
): DriveOutcome {
  const prepared = prepareEntrypointRun(
    failureOutput,
    failingAttempts,
    options
  );
  try {
    const run = spawnSync(process.execPath, [prepared.entrypointPath], {
      encoding: "utf8",
      env: prepared.env,
      timeout: 30_000,
      maxBuffer: DRIVE_MAX_BUFFER_BYTES,
    });
    if (run.error) {
      throw run.error;
    }
    return {
      attempts: readAttempts(prepared.attemptFile),
      status: run.status,
      output: `${run.stdout}${run.stderr}`,
      stdoutBytes: run.stdout.length,
      stderrBytes: run.stderr.length,
    };
  } finally {
    prepared.dispose();
  }
}

type PreparedRun = {
  entrypointPath: string;
  env: Record<string, string | undefined>;
  attemptFile: string;
  dispose: () => void;
};

function prepareEntrypointRun(
  failureOutput: string,
  failingAttempts: number,
  options: DriveOptions
): PreparedRun {
  const workspace = mkdtempSync(path.join(tmpdir(), "electron-builder-drive-"));
  const runId = path.basename(workspace).replace(UNSAFE_STAGE_ID_CHARS, "");
  const stageRoot = path.join(
    tmpdir(),
    "closedloop-desktop-packaging-stage",
    runId
  );
  const dispose = () => {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(stageRoot, { recursive: true, force: true });
  };
  try {
    const scriptsDir = path.join(workspace, "scripts");
    const binDir = path.join(workspace, "bin");
    const attemptFile = path.join(workspace, "attempts");
    mkdirSync(scriptsDir);
    mkdirSync(binDir);
    mkdirSync(stageRoot, { recursive: true });
    for (const name of ENTRYPOINT_CHAIN) {
      copyFileSync(
        path.join(REAL_SCRIPTS_DIR, name),
        path.join(scriptsDir, name)
      );
    }
    writeFileSync(attemptFile, "0");
    writeFileSync(
      path.join(binDir, "electron-builder"),
      STUB_ELECTRON_BUILDER,
      {
        mode: 0o755,
      }
    );

    const env: Record<string, string | undefined> = {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
      GITHUB_RUN_ID: runId,
      STUB_ATTEMPT_FILE: attemptFile,
      STUB_FAILING_ATTEMPTS: String(failingAttempts),
      STUB_FAILURE_OUTPUT: failureOutput,
      STUB_NOISE_LINES: String(options.noiseLines ?? 0),
      STUB_FLOOD_BYTES: String(options.floodBytes ?? 0),
      STUB_TERMINATE_SIGNAL: options.terminateSignal ?? "",
      STUB_CONGESTED_FAILURE_STREAM: options.congestedFailureStream ?? "",
      STUB_RELEASE_FIFO: options.releaseFifo ?? "",
    };
    for (const name of REQUIRED_MAC_SIGNING_ENV_VARS) {
      delete env[name];
    }

    return {
      entrypointPath: path.join(scriptsDir, ENTRYPOINT),
      env,
      attemptFile,
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

function readAttempts(attemptFile: string): number {
  return Number.parseInt(readFileSync(attemptFile, "utf8"), 10);
}

type ReleasedOutcome = {
  attempts: number;
  status: number | null;
  output: string;
  floodBytesAfterDiagnostic: number;
};

async function driveEntrypointReleasedAfterDiagnostic(
  congestedFailureStream: "stdout" | "stderr",
  floodBytes: number
): Promise<ReleasedOutcome> {
  const fifoDir = mkdtempSync(path.join(tmpdir(), "electron-builder-release-"));
  const releaseFifo = path.join(fifoDir, "release");
  const mkfifo = spawnSync("mkfifo", [releaseFifo], { encoding: "utf8" });
  if (mkfifo.status !== 0) {
    throw new Error(`mkfifo ${releaseFifo} failed: ${mkfifo.stderr}`);
  }
  const prepared = prepareEntrypointRun(OBSERVED_TIMESTAMP_FAILURE, 1, {
    congestedFailureStream,
    floodBytes,
    releaseFifo,
  });
  try {
    const child = spawn(process.execPath, [prepared.entrypointPath], {
      env: prepared.env,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30_000,
    });
    let output = "";
    let carried = "";
    let released = false;
    let releaseError: unknown;
    let floodBytesAfterDiagnostic = 0;
    const observe = (stream: "stdout" | "stderr", chunk: string) => {
      output += chunk;
      if (stream !== congestedFailureStream) {
        if (released) {
          floodBytesAfterDiagnostic += chunk.length;
        }
        return;
      }
      carried += chunk;
      if (released || !carried.includes(OBSERVED_TIMESTAMP_FAILURE)) {
        return;
      }
      released = true;
      try {
        openRelease(releaseFifo);
      } catch (error) {
        releaseError = error;
      }
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => observe("stdout", chunk));
    child.stderr.on("data", (chunk: string) => observe("stderr", chunk));
    const status = await new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    if (releaseError) {
      throw releaseError;
    }
    return {
      attempts: readAttempts(prepared.attemptFile),
      status,
      output,
      floodBytesAfterDiagnostic,
    };
  } finally {
    prepared.dispose();
    rmSync(fifoDir, { recursive: true, force: true });
  }
}

function openRelease(releaseFifo: string): void {
  // biome-ignore lint/suspicious/noBitwiseOperators: open(2) flags are a bitmask, and there is no string spelling of O_NONBLOCK.
  const fd = openSync(releaseFifo, constants.O_WRONLY | constants.O_NONBLOCK);
  try {
    writeSync(fd, "release\n");
  } finally {
    closeSync(fd);
  }
}

describe("ISS-10381: only a transient signing failure is retryable", () => {
  test("the Apple timestamp-authority failure this ticket was filed for", () => {
    assert.equal(
      classifyRetryableMacSigningFailure(OBSERVED_TIMESTAMP_FAILURE),
      TIMESTAMP_AUTHORITY
    );
  });

  test("codesign's sibling timestamp-service refusal", () => {
    assert.equal(
      classifyRetryableMacSigningFailure(
        "locale.pak: The timestamp service is not available."
      ),
      TIMESTAMP_AUTHORITY
    );
  });

  for (const [label, output] of Object.entries(
    NON_RETRYABLE_SIGNING_FAILURES
  )) {
    test(`${label} is never retried`, () => {
      assert.equal(classifyRetryableMacSigningFailure(output), null);
    });
  }

  test("an unrecognised failure is not retryable", () => {
    assert.equal(
      classifyRetryableMacSigningFailure("⨯ something nobody has seen before"),
      null
    );
    assert.equal(classifyRetryableMacSigningFailure(""), null);
  });

  test("matches wherever in the text it is given the line falls", () => {
    const noise = "• packaging platform=darwin\n".repeat(200);
    assert.equal(
      classifyRetryableMacSigningFailure(
        `${noise}${OBSERVED_TIMESTAMP_FAILURE}\n${noise}`
      ),
      TIMESTAMP_AUTHORITY
    );
  });

  test("no pattern matches across the join between the two tails", () => {
    const stdoutTail = "locale.pak: A timestamp was expected";
    const stderrTail = "but was not found.";

    assert.equal(
      classifyRetryableMacSigningFailure(`${stdoutTail}\n${stderrTail}`),
      null
    );
    assert.equal(classifyRetryableMacSigningFailure(stdoutTail), null);
    assert.equal(classifyRetryableMacSigningFailure(stderrTail), null);
    assert.equal(
      classifyRetryableMacSigningFailure(`${stdoutTail} ${stderrTail}`),
      TIMESTAMP_AUTHORITY
    );
  });
});

describe("ISS-10381: the entrypoint retries the signing step once", () => {
  test("a transient failure is retried, and the run says it was", () => {
    const outcome = driveEntrypointCopy(OBSERVED_TIMESTAMP_FAILURE, 1);

    assert.equal(outcome.attempts, 2);
    assert.equal(outcome.status, 0);
    assert.ok(
      outcome.output.includes(RETRY_ANNOTATION),
      "a green run that needed a retry must still announce it, or a degrading signing service is invisible"
    );
    assert.ok(outcome.output.includes(TIMESTAMP_AUTHORITY));
  });

  test("a non-transient failure fails on the first attempt", () => {
    const outcome = driveEntrypointCopy(ISS_9161_KEYCHAIN_FAILURE, 1);

    assert.equal(outcome.attempts, 1);
    assert.notEqual(outcome.status, 0);
    assert.ok(!outcome.output.includes(RETRY_ANNOTATION));
    assert.ok(
      outcome.output.includes(ISS_9161_KEYCHAIN_FAILURE),
      "the original error must still be legible; it is what a reader acts on"
    );
  });

  test("one retry, never a loop", () => {
    const outcome = driveEntrypointCopy(OBSERVED_TIMESTAMP_FAILURE, 99);

    assert.equal(outcome.attempts, 2);
    assert.notEqual(outcome.status, 0);
  });

  test("the failure is still found under a packaging log that overruns the window", () => {
    const outcome = driveEntrypointCopy(OBSERVED_TIMESTAMP_FAILURE, 1, {
      noiseLines: 2000,
    });

    assert.equal(outcome.attempts, 2);
    assert.equal(outcome.status, 0);
    assert.ok(outcome.output.includes(RETRY_ANNOTATION));
  });

  test("a successful first attempt is never retried", () => {
    const outcome = driveEntrypointCopy(OBSERVED_TIMESTAMP_FAILURE, 0);

    assert.equal(outcome.attempts, 1);
    assert.equal(outcome.status, 0);
    assert.ok(!outcome.output.includes(RETRY_ANNOTATION));
  });

  test("a signal-killed attempt is never retried, whatever its output says", () => {
    const outcome = driveEntrypointCopy(OBSERVED_TIMESTAMP_FAILURE, 1, {
      terminateSignal: "TERM",
    });

    assert.equal(outcome.attempts, 1);
    assert.notEqual(outcome.status, 0);
    assert.ok(!outcome.output.includes(RETRY_ANNOTATION));
  });

  test("a multi-megabyte packaging log is forwarded whole, and still classified", () => {
    const floodBytes = 2 * 1024 * 1024;
    const outcome = driveEntrypointCopy(OBSERVED_TIMESTAMP_FAILURE, 1, {
      floodBytes,
    });

    assert.equal(outcome.attempts, 2);
    assert.equal(outcome.status, 0);
    assert.equal(outcome.stdoutBytes, floodBytes + STUB_SUCCESS_STDOUT.length);
    assert.ok(outcome.output.includes(RETRY_ANNOTATION));
  });

  test("forwards the child's streams with `pipe`, never a bare sink write", () => {
    const entrypoint = parseDesktopScript(ENTRYPOINT);

    assert.deepEqual(methodsCalledOn(entrypoint, "child.stdout"), [
      "on",
      "pipe",
    ]);
    assert.deepEqual(methodsCalledOn(entrypoint, "child.stderr"), [
      "on",
      "pipe",
    ]);
    assert.deepEqual(methodsCalledOn(entrypoint, "process.stdout"), []);
    assert.deepEqual(methodsCalledOn(entrypoint, "process.stderr"), []);
  });
});

describe("ISS-10547: a flood on one stream cannot evict the other's diagnostic", () => {
  const CONGESTION_FLOOD_BYTES = 512 * 1024;
  const CONGESTION_CASE_TIMEOUT_MS = 60_000;

  test("the stderr diagnostic survives a stdout flood forced to arrive after it", {
    timeout: CONGESTION_CASE_TIMEOUT_MS,
  }, async () => {
    const outcome = await driveEntrypointReleasedAfterDiagnostic(
      "stderr",
      CONGESTION_FLOOD_BYTES
    );

    assert.equal(outcome.attempts, 2);
    assert.equal(outcome.status, 0);
    assert.ok(outcome.output.includes(RETRY_ANNOTATION));
    assert.ok(
      outcome.floodBytesAfterDiagnostic >= CONGESTION_FLOOD_BYTES,
      "the whole flood must have landed after the diagnostic and overrun the window, or this case proves nothing"
    );
  });

  test("the stdout diagnostic survives a stderr flood forced to arrive after it", {
    timeout: CONGESTION_CASE_TIMEOUT_MS,
  }, async () => {
    const outcome = await driveEntrypointReleasedAfterDiagnostic(
      "stdout",
      CONGESTION_FLOOD_BYTES
    );

    assert.equal(outcome.attempts, 2);
    assert.equal(outcome.status, 0);
    assert.ok(outcome.output.includes(RETRY_ANNOTATION));
    assert.ok(
      outcome.floodBytesAfterDiagnostic >= CONGESTION_FLOOD_BYTES,
      "the whole flood must have landed after the diagnostic and overrun the window, or this case proves nothing"
    );
  });
});

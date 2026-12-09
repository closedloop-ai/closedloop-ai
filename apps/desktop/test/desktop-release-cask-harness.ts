/**
 * ISS-14305: executes `desktop-release.yml`'s Homebrew cask steps' REAL `run:`
 * bodies in a sandbox, with a scripted `gh` first on PATH, so the tap write is
 * covered by behavior rather than by the words that implement it. Same shape as
 * `desktop-release-promotion-harness.ts`. ISS-14311 runs
 * `closedloop-release-publish.yml`'s formula bump through it too.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const CASK_HARNESS_VERSION = "1.2.3";
export const DISPATCH_REVISION_PATH = ".dispatch-revision";

const BASE64_LINE_PATTERN = /.{60}/g;

/**
 * Records each PUT's argv. Answers the contents read as gh prints
 * `--jq '.sha, .content'` (the sha, then the file as wrapped base64) or
 * `--jq .sha` from GH_STUB_TAP_SHA and GH_STUB_TAP_CONTENT, or fails as
 * GH_STUB_READ_BODY and GH_STUB_READ_ERROR say; any other filter fails.
 */
const GH_CASK_STUB = `#!/usr/bin/env bash
if [ "$1 $2" = "api --method" ]; then
  printf '%s\\n' "$@" > "$GH_STUB_PUT_ARGS"
  exit 0
fi
case "$*" in
  *"--jq .sha, .content" | *"--jq .sha") ;;
  *) echo "gh stub: unmodeled read: $*" >&2; exit 2 ;;
esac
if [ -n "\${GH_STUB_TAP_SHA:-}" ]; then
  printf '%s\\n' "$GH_STUB_TAP_SHA"
  [ -z "\${GH_STUB_TAP_CONTENT:-}" ] || printf '%s\\n' "$GH_STUB_TAP_CONTENT"
  exit 0
fi
printf '%s\\n' "$GH_STUB_READ_BODY"
printf '%s\\n' "$GH_STUB_READ_ERROR" >&2
exit 1
`;

export type CaskStepOptions = {
  files?: Record<string, string>;

  linkDispatchRevision?: boolean;

  tapSha?: string;

  tapCask?: string;
  /** How the contents read fails when `tapSha` is unset; a 404 by default. */
  tapReadFailure?: TapReadFailure;

  collect?: readonly string[];
};

export type CaskStepResult = {
  status: number | null;
  stdout: string;
  stderr: string;

  githubOutput: string;

  putArgs: string[];

  collected: Record<string, string | undefined>;
};

export function runCaskStep(
  run: string,
  options: CaskStepOptions
): CaskStepResult {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-cask-step-"));
  try {
    for (const [relative, content] of Object.entries(options.files ?? {})) {
      fs.mkdirSync(path.dirname(path.join(root, relative)), {
        recursive: true,
      });
      fs.writeFileSync(path.join(root, relative), content);
    }
    if (options.linkDispatchRevision) {
      fs.symlinkSync(
        path.resolve(import.meta.dirname, "../../.."),
        path.join(root, DISPATCH_REVISION_PATH)
      );
    }
    const binDir = path.join(root, "stub-bin");
    fs.mkdirSync(binDir);
    fs.writeFileSync(path.join(binDir, "gh"), GH_CASK_STUB, { mode: 0o755 });
    const putArgsFile = path.join(root, "gh-put-args");
    const githubOutputFile = path.join(root, "github-output");
    fs.writeFileSync(githubOutputFile, "");

    const result = spawnSync("bash", ["-c", run], {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        GH_STUB_PUT_ARGS: putArgsFile,
        GH_STUB_READ_BODY: (options.tapReadFailure ?? TAP_READ_NOT_FOUND).body,
        GH_STUB_READ_ERROR: (options.tapReadFailure ?? TAP_READ_NOT_FOUND)
          .stderr,
        GH_STUB_TAP_SHA: options.tapSha ?? "",

        GH_STUB_TAP_CONTENT: Buffer.from(options.tapCask ?? "")
          .toString("base64")
          .replace(BASE64_LINE_PATTERN, "$&\n")
          .trimEnd(),
        GITHUB_OUTPUT: githubOutputFile,

        VERSION: CASK_HARNESS_VERSION,
        PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
      },
    });
    if (result.error) {
      throw result.error;
    }
    const collected: Record<string, string | undefined> = {};
    for (const relative of options.collect ?? []) {
      const file = path.join(root, relative);
      collected[relative] = fs.existsSync(file)
        ? fs.readFileSync(file, "utf8")
        : undefined;
    }
    return {
      status: result.status,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      githubOutput: fs.readFileSync(githubOutputFile, "utf8"),
      putArgs: fs.existsSync(putArgsFile)
        ? fs.readFileSync(putArgsFile, "utf8").split("\n").filter(Boolean)
        : [],
      collected,
    };
  } finally {
    fs.rmSync(root, { force: true, recursive: true });
  }
}

// A failed read exits 1, prints the error body on stdout even with `--jq`, and
// prints `gh: <message> (HTTP <status>)` on stderr (gh 2.105.0, run against a
// missing path; `pkg/cmd/api/api.go`).
type TapReadFailure = { body: string; stderr: string };
const TAP_READ_NOT_FOUND: TapReadFailure = {
  body: '{"message":"Not Found","status":"404"}',
  stderr: "gh: Not Found (HTTP 404)",
};

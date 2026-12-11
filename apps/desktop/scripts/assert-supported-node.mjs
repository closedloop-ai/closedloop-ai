// @ts-check

import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RANGE_TERM_PATTERN = /^(\^|>=)(\d+)(?:\.(\d+))?(?:\.(\d+))?$/;
const VERSION_PATTERN =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * @typedef {"supported" | "unsupported" | "undecidable"} NodeSupportVerdict
 */

/**
 * @typedef {object} ParsedVersion
 * @property {number[]} tuple [major, minor, patch].
 * @property {boolean} isPrerelease Whether a `-tag` suffix was present. Carried
 *   separately from the tuple because it changes the answer without changing
 *   the ordering the tuple encodes.
 */

/**
 * Compare two [major, minor, patch] tuples.
 *
 * @param {readonly number[]} a
 * @param {readonly number[]} b
 * @returns {number}
 */
function compareVersions(a, b) {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) {
      return a[index] - b[index];
    }
  }
  return 0;
}

/**
 * @param {string} value
 * @returns {ParsedVersion | null}
 */
function parseVersion(value) {
  const match = VERSION_PATTERN.exec(value.trim());
  if (!match) {
    return null;
  }
  return {
    tuple: [Number(match[1]), Number(match[2]), Number(match[3])],
    isPrerelease: match[4] !== undefined,
  };
}

/**
 * @param {string} term
 * @param {ParsedVersion} version
 * @returns {boolean | null} null when the term's grammar is unrecognised.
 */
function satisfiesTerm(term, version) {
  const match = RANGE_TERM_PATTERN.exec(term.trim());
  if (!match) {
    return null;
  }
  if (version.isPrerelease) {
    return false;
  }
  const base = [Number(match[2]), Number(match[3] ?? 0), Number(match[4] ?? 0)];
  if (compareVersions(version.tuple, base) < 0) {
    return false;
  }
  return match[1] === ">=" || version.tuple[0] === base[0];
}

/**
 * Decide whether `nodeVersion` satisfies a dependency-cruiser-style range.
 *
 * @param {string} nodeVersion e.g. "25.9.0" or "v25.9.0".
 * @param {string} range e.g. "^22||^24||>=26".
 * @returns {NodeSupportVerdict}
 */
export function evaluateNodeSupport(nodeVersion, range) {
  const version = parseVersion(nodeVersion);
  if (!version) {
    return "undecidable";
  }
  const terms = range.split("||").filter((term) => term.trim().length > 0);
  if (terms.length === 0) {
    return "undecidable";
  }
  let sawUnrecognisedTerm = false;
  for (const term of terms) {
    const satisfied = satisfiesTerm(term, version);
    if (satisfied === true) {
      return "supported";
    }
    if (satisfied === null) {
      sawUnrecognisedTerm = true;
    }
  }
  return sawUnrecognisedTerm ? "undecidable" : "unsupported";
}

/**
 * Locate the installed dependency-cruiser manifest by walking `node_modules`
 * the way Node's own resolver does. `require.resolve` cannot be used: the
 * package publishes an `exports` map with neither a main nor `./package.json`.
 *
 * @param {string} fromDirectory
 * @returns {string | null}
 */
export function findDependencyCruiserManifest(fromDirectory) {
  let directory = fromDirectory;
  for (;;) {
    const candidate = path.join(
      directory,
      "node_modules",
      "dependency-cruiser",
      "package.json"
    );
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = path.dirname(directory);
    if (parent === directory) {
      return null;
    }
    directory = parent;
  }
}

/**
 * @param {object} input
 * @param {string} input.nodeVersion
 * @param {string} input.range
 * @param {string | null} input.pinnedVersion Contents of .nvmrc, when readable.
 * @returns {string}
 */
export function formatUnsupportedNodeMessage({
  nodeVersion,
  range,
  pinnedVersion,
}) {
  const pinnedLine = pinnedVersion
    ? `This repo pins Node ${pinnedVersion} in .nvmrc, which every CI workflow consumes\nvia \`node-version-file\`, so CI is unaffected — only your shell is off-pin.`
    : "This repo pins its Node version in .nvmrc, which every CI workflow consumes\nvia `node-version-file`.";

  return `
apps/desktop preflight cannot run on Node ${nodeVersion}.

dependency-cruiser — the engine behind \`pnpm assert:design-system-boundary\` —
supports node ${range} and refuses everything else, because it tracks the
Node.js release cycle and skips the odd-numbered Current lines.

${pinnedLine}

Switch to the pinned version and re-run, e.g. one of:

    nvm use
    mise use node@${pinnedVersion ?? "<.nvmrc version>"}
    fnm use

then confirm with \`node --version\` before retrying.

Do NOT work around this by dropping assert:design-system-boundary from
test:preflight or by committing with --no-verify: that turns a gate that fails
loudly into one that is silently absent.
`;
}

/**
 * @param {object} input
 * @param {string} input.nodeVersion
 * @param {string} input.scriptDirectory
 * @param {string} input.repoRoot
 * @returns {{ verdict: NodeSupportVerdict, message: string | null }}
 */
export function checkPreflightNode({ nodeVersion, scriptDirectory, repoRoot }) {
  const manifestPath = findDependencyCruiserManifest(scriptDirectory);
  if (!manifestPath) {
    return { verdict: "undecidable", message: null };
  }

  let range;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    range = manifest?.engines?.node;
  } catch {
    return { verdict: "undecidable", message: null };
  }
  if (typeof range !== "string" || range.trim().length === 0) {
    return { verdict: "undecidable", message: null };
  }

  const verdict = evaluateNodeSupport(nodeVersion, range);
  if (verdict !== "unsupported") {
    return { verdict, message: null };
  }

  let pinnedVersion = null;
  try {
    const nvmrcPath = path.join(repoRoot, ".nvmrc");
    if (existsSync(nvmrcPath)) {
      pinnedVersion = readFileSync(nvmrcPath, "utf8").trim() || null;
    }
  } catch {
    pinnedVersion = null;
  }

  return {
    verdict,
    message: formatUnsupportedNodeMessage({
      nodeVersion,
      range,
      pinnedVersion,
    }),
  };
}

/**
 * The repo root, relative to this script's own directory
 * (`<root>/apps/desktop/scripts`). Exported because it is where `.nvmrc` is
 * read from, and naming the pinned version is the entire capability this guard
 * buys over dependency-cruiser's own refusal: get the derivation wrong and the
 * message silently degrades to the generic branch while still exiting 1.
 *
 * @param {string} fromScriptDirectory
 * @returns {string}
 */
export function resolveRepoRootFrom(fromScriptDirectory) {
  return path.resolve(fromScriptDirectory, "..", "..", "..");
}

/**
 * Whether this module was invoked as the CLI, compared by REALPATH.
 *
 * ISS-5730 established this for enforcement entrypoints; `isCliInvocation` in
 * scripts/deploy/summarize-playwright-results.ts is the canonical owner and
 * carries the full rationale. It cannot be imported here — that module is
 * TypeScript and this one is bare-node `.mjs` run by `package.json` — so the
 * semantics are mirrored rather than a third copy of the fragile idiom.
 *
 * The plain `process.argv[1] === fileURLToPath(import.meta.url)` comparison is
 * symlink-fragile: node reports `argv[1]` as the path the process was invoked
 * BY, while `import.meta.url` is the module's resolved realpath. On a checkout
 * reached through a symlink the two differ, the guard is false, and this script
 * exits 0 having enforced nothing — after which `&&` runs depcruise, which
 * refuses with the bare remedy-free error this whole file exists to replace.
 *
 * @param {string} importMetaUrl
 * @returns {boolean}
 */
export function isCliInvocation(importMetaUrl) {
  const entryPath = process.argv[1];
  const modulePath = fileURLToPath(importMetaUrl);
  if (!entryPath) {
    return false;
  }
  try {
    return realpathSync(entryPath) === realpathSync(modulePath);
  } catch {
    return entryPath === modulePath;
  }
}

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));

if (isCliInvocation(import.meta.url)) {
  const { verdict, message } = checkPreflightNode({
    nodeVersion: process.versions.node,
    scriptDirectory,
    repoRoot: resolveRepoRootFrom(scriptDirectory),
  });
  if (verdict === "unsupported" && message) {
    process.stderr.write(message);
    process.exitCode = 1;
  }
}

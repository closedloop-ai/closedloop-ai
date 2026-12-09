// @ts-check

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const PLACEHOLDER_PATTERN = /\{\{[A-Z0-9]+\}\}/;
const PUBLIC_RELEASE_REPOSITORY = "closedloop-ai/closedloop-ai";

/** The tag on the public repository. Never repo-global Latest (apps/desktop/AGENTS.md, Release Contract). @param {string} version */
export function closedloopReleaseTag(version) {
  return `closedloop-v${version}`;
}

/** @param {string} version */
export function closedloopTarballName(version) {
  return `closedloop-${version}.tar.gz`;
}

/** @param {string} version */
export function closedloopTarballUrl(version) {
  return `https://github.com/${PUBLIC_RELEASE_REPOSITORY}/releases/download/${closedloopReleaseTag(version)}/${closedloopTarballName(version)}`;
}

/**
 * @param {string} template
 * @param {{ version: string, sha256: string }} release
 * @returns {string}
 */
export function renderClosedloopFormula(template, release) {
  return renderHomebrewTemplate(
    template.replaceAll("{{URL}}", closedloopTarballUrl(release.version)),
    release,
    "formula"
  );
}

/**
 * The cask builds its URL from `version` in Ruby, so only the version and the
 * DMG's digest are filled in.
 * @param {string} template
 * @param {{ version: string, sha256: string }} release
 * @returns {string}
 */
export function renderClosedloopDesktopCask(template, release) {
  return renderHomebrewTemplate(template, release, "cask");
}

/**
 * @param {string} template
 * @param {{ version: string, sha256: string }} release
 * @param {string} kind
 * @returns {string}
 */
function renderHomebrewTemplate(template, { version, sha256 }, kind) {
  if (!VERSION_PATTERN.test(version)) {
    throw new Error(`Invalid closedloop version: ${version}`);
  }
  if (!SHA256_PATTERN.test(sha256)) {
    throw new Error(`Invalid sha256: ${sha256}`);
  }
  const rendered = template
    .replaceAll("{{VERSION}}", version)
    .replaceAll("{{SHA256}}", sha256);
  if (PLACEHOLDER_PATTERN.test(rendered)) {
    throw new Error(`The ${kind} template has an unknown placeholder.`);
  }
  return rendered;
}

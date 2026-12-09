// @ts-check

export const REQUIRED_MAC_SIGNING_ENV_VARS = Object.freeze([
  "CSC_LINK",
  "CSC_KEY_PASSWORD",
  "APPLE_ID",
  "APPLE_APP_SPECIFIC_PASSWORD",
  "APPLE_TEAM_ID",
]);

export const MacSigningMode = Object.freeze({
  Signed: "signed",
  Unsigned: "unsigned",
  Partial: "partial",
  Misconfigured: "misconfigured",
});

/**
 * @typedef {object} MacSigningClassification
 * @property {"signed" | "unsigned" | "partial" | "misconfigured"} mode
 * @property {string[]} emptyDefined Required vars that are defined but blank.
 * @property {string[]} absent Required vars that are not defined at all.
 * @property {string[]} configured Required vars carrying a non-blank value.
 */

/**
 * Classify an environment's macOS signing secrets.
 *
 * Unset (as opposed to empty) vars are intentionally tolerated by the caller:
 * that is how a developer builds locally without a certificate. What is never
 * tolerated is a var that exists and carries nothing — that means a secret
 * reference resolved to the empty string.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {MacSigningClassification}
 */
export function classifyMacSigningEnv(env) {
  /** @type {string[]} */
  const emptyDefined = [];
  /** @type {string[]} */
  const absent = [];
  /** @type {string[]} */
  const configured = [];

  for (const name of REQUIRED_MAC_SIGNING_ENV_VARS) {
    if (!(name in env)) {
      absent.push(name);
      continue;
    }
    if ((env[name] ?? "").trim() === "") {
      emptyDefined.push(name);
      continue;
    }
    configured.push(name);
  }

  return {
    mode: macSigningMode(emptyDefined, absent, configured),
    emptyDefined,
    absent,
    configured,
  };
}

/**
 * The refusal message for a `misconfigured` environment.
 *
 * It names the offending vars and both remedies, because the two audiences hit
 * this from opposite directions: CI needs the org-secret sharing fixed, a
 * developer needs to UNSET the vars rather than blank them.
 *
 * @param {readonly string[]} emptyDefinedNames
 * @returns {string}
 */
export function macSigningFailureMessage(emptyDefinedNames) {
  return [
    `macOS signing/notarization env var(s) defined but empty: ${emptyDefinedNames.join(", ")}.`,
    "This usually means the org-level Apple signing secrets are not shared with this",
    "repository, so the workflow's secrets.APPLE_* references expand to empty",
    "strings. Ask an org admin to add this repo to the repository access of the",
    "closedloop-ai org secrets: APPLE_CSC_LINK, APPLE_CSC_KEY_PASSWORD, APPLE_ID,",
    "APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID (Org → Settings → Secrets and",
    "variables → Actions → Organization secrets).",
    "",
    "To build locally WITHOUT signing, unset CSC_LINK/CSC_KEY_PASSWORD entirely",
    "(leave them undefined) so electron-builder ad-hoc-signs the app.",
  ].join("\n");
}

/**
 * @param {readonly string[]} emptyDefined
 * @param {readonly string[]} absent
 * @param {readonly string[]} configured
 * @returns {"signed" | "unsigned" | "partial" | "misconfigured"}
 */
function macSigningMode(emptyDefined, absent, configured) {
  if (emptyDefined.length > 0) {
    return MacSigningMode.Misconfigured;
  }
  if (absent.length === 0) {
    return MacSigningMode.Signed;
  }
  if (configured.length === 0) {
    return MacSigningMode.Unsigned;
  }
  return MacSigningMode.Partial;
}

const RETRYABLE_MAC_SIGNING_FAILURES = Object.freeze([
  Object.freeze({
    label: "Apple timestamp authority",
    pattern:
      /A timestamp was expected but was not found|timestamp service is not available/i,
  }),
]);

/**
 * Name the transient class in a failed packaging run's output, or `null` when
 * nothing in it is known to be transient.
 *
 * The caller passes a bounded TAIL of each of the run's output streams, joined
 * — which is where electron-builder's failure always is, since it stops at the
 * error. Per stream, not one shared tail, because the two are separate OS pipes
 * and a stdout flood would otherwise evict a stderr diagnostic (ISS-10547). So
 * this is not one contiguous slice of the run: match within a line, never
 * across the join.
 *
 * @param {string} output
 * @returns {string | null}
 */
export function classifyRetryableMacSigningFailure(output) {
  for (const { label, pattern } of RETRYABLE_MAC_SIGNING_FAILURES) {
    if (pattern.test(output)) {
      return label;
    }
  }
  return null;
}

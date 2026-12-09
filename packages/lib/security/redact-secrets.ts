/**
 * @file redact-secrets.ts
 * @description FEAT 019f881c-99f3 ([Security] Redact easily-identifiable secrets
 * in session transcripts). Single source of truth for pattern-based secret
 * redaction, shared by BOTH the desktop sync producer
 * (`apps/desktop/src/main/agent-sync/agent-session-sync-metadata.ts`
 * `compactSessionMetadataForSync`) and the server-side persist sanitizer
 * (`apps/api/app/agent-sessions/service/metadata-sanitizer.ts`
 * `sanitizeMetadataForPersist`).
 *
 * A live `sk_live_…` API key was rendered UNREDACTED in a session transcript.
 * The `metadata.messages[].text` preview is the DISPLAY source for the branch
 * merged trace and session-detail timeline (`agent-session-detail-projection.ts`
 * `metadataMessages()` → `messageToTimelineEvent` `detail`), and it is the one
 * place conversation text still crosses to the cloud DB and UI. Redacting here —
 * at the SAME normalization boundary that already length-caps that preview —
 * guarantees a recognizable secret never persists to server storage nor reaches
 * the UI, on both the desktop-capture and non-desktop (direct API / MCP / test
 * harness) lanes. Extracting the pattern list + redactor into this one module is
 * what keeps the two lanes from drifting.
 *
 * TWO secret vocabularies exist in this repo and they remain SEPARATE. This one
 * is the session-transcript set; `packages/loops-api/src/secret-value-pattern.ts`
 * is the telemetry set (Datadog intake, the console JSON line, the desktop
 * exception path). ISS-6799 resolved the reconciliation question left open by
 * ISS-6233/ISS-6709 as follows: the five families that existed only in the
 * telemetry set — `ya29.`, `1//`, `glpat-`, `npm_`, `re_` — are ADDED here as
 * their own declarations (option 2 on the ticket), because they were reaching
 * the agent-coaching LLM seam unredacted. The sets were NOT merged: they front
 * different sinks with different over-redaction costs (a telemetry line is read
 * by an operator; a transcript preview is rendered back to the user who wrote
 * it), which is why this file's `re_` guard is shaped differently from the
 * telemetry twin's. Nothing enforces agreement between the two lists: adding a
 * family to either still means adding it to the other by hand, and that
 * enumeration is prose, not a guard.
 *
 * ISS-6992 then adjudicated the two differences ISS-6799 had recorded but not
 * decided, and the decision is stated here as well as at the telemetry list so
 * neither reader has to take the other file's word for it:
 *   - GitHub `ghr_`, which this file's `gh[pousr]_` carried and the telemetry
 *     twin's `gh[opsu]_` did not, was DRIFT. The body class collides with no
 *     prose, so the over-redaction argument that shapes `re_` below has no
 *     analogue; nothing here changes, and the telemetry twin is now
 *     `gh[oprsu]_`.
 *   - The telemetry `re_` body class, which could not cross an underscore and
 *     so missed a SEGMENTED key, was also DRIFT — that sink's pre-existing
 *     10-char base62 floor already matched `re_evaluation`-style prose, so it
 *     was never the side buying prose fidelity. The telemetry twin is now
 *     `re_[A-Za-z0-9_]{10,}`.
 * `re_` therefore still diverges, deliberately, but now in ONE direction only:
 * the extra digit-and-uppercase requirement below is this sink's alone, because
 * this is the sink whose output is rendered back to the user who wrote it. An
 * all-lowercase body between 10 and 19 chars is matched THERE and not HERE, on
 * purpose. See the long comment on the `re_` pattern for the reasoning.
 *
 * ISS-6993 added nine families to BOTH sets at once — bare `eyJ` JWTs, PEM
 * private-key blocks, `scheme://user:pass@` URL userinfo, and the `hf_`, `gsk_`,
 * `SG.`, `dapi`, `figd_`, `lin_api_` vendor prefixes — because they were in
 * NEITHER and so redacted nowhere. Eight of the nine came out with a
 * byte-identical SOURCE STRING on both sides, which is a finding rather than a
 * merge: the ownership question was asked per class and no per-sink cost
 * difference was found for any of them. Every one either excludes `_` from its
 * body class or demands a multi-segment shape, so none can bite a snake_case
 * identifier the way an unguarded `re_` would, and there was nothing to trade
 * away on either side. The ninth, `urlUserinfoCredential`, captures the scheme
 * HERE so the host and path survive; the telemetry consumers replace the whole
 * match, so that side needs no capture. The two sets remain separate declarations.
 *
 * FLAGS ARE NOT PART OF THAT EQUIVALENCE, and the difference is universal rather
 * than per-family. Every pattern in this file is case-SENSITIVE, per the
 * documented-casing convention stated below; the telemetry file compiles its
 * whole alternation with `i`, so it also matches casings no provider issues.
 * That has always been true of `ghp_`, `npm_`, and `glpat-` here just as much as
 * of the families ISS-6993 added — do not read an identical source string as
 * identical behaviour on a mixed-case input.
 *
 * That enumeration is prose, but it is no longer the only thing holding the two
 * sets together: `apps/desktop/test/secret-vocabulary-agreement.test.ts`
 * (ISS-6992) fails when a telemetry family has neither a byte-identical twin
 * here nor a recorded reason for differing — the guard the `ghr_` and segmented
 * `re_` drifts slipped past. Adding a family to either set still means adding it
 * to the other by hand; the guard tells you when you forgot.
 *
 * Boundary: this redacts the strings its CALLERS hand it — the sync/persist
 * metadata preview, the redacted JSONL upload stream, the desktop coaching
 * payload, and agent-component definition text on the invocation and inventory
 * sync lanes (ISS-4965). It does NOT reach the raw sources those are derived
 * from: the agent's own transcript files on local disk, the desktop SQLite
 * `event` rows, and the desktop's own definition files and component rows still
 * hold whatever was written. A clean output here means the
 * derived sink is clean, not that the credential was never captured.
 *
 * Design constraints:
 * - Redact by matching real secret PREFIXES/SHAPES + a length/entropy guard, so
 *   ordinary prose (any word with an underscore, a short `sk-` fragment, a bare
 *   `Bearer` with no token) is never touched. See `redactSecrets` guards.
 * - Replace each secret span with a stable, byte-free marker of the form
 *   `[REDACTED:<label>]` (e.g. `[REDACTED:sk_live]`). The marker preserves the
 *   KIND of secret so a redaction is recognizable without leaking any bytes.
 * - Browser-safe (no `node:*` / `Buffer` / `process`) so it typechecks under the
 *   `@repo/lib` `types: []` guard and runs identically on desktop and cloud.
 * - Hot sync path: all patterns are module-level pre-compiled regexes and
 *   `redactSecrets` is a single `String.prototype.replace` pass per pattern with
 *   no allocation when the input is clean (early `SECRET_PRETEST` bail).
 */

export const REDACTION_MARKER_PREFIX = "[REDACTED:";

function marker(label: string): string {
  return `${REDACTION_MARKER_PREFIX}${label}]`;
}

export const PEM_TERMINATED_PATTERN =
  /-----END(?:[A-Z ]+)?PRIVATE KEY(?: BLOCK)?-----$/;

export type SecretPatternLabel =
  | "pemPrivateKeyBlock"
  | "urlUserinfoCredential"
  | "stripeKey"
  | "stripeWebhookSecret"
  | "githubToken"
  | "githubFineGrainedPat"
  | "awsAccessKeyId"
  | "googleApiKey"
  | "slackToken"
  | "huggingFaceToken"
  | "groqKey"
  | "sendGridKey"
  | "databricksToken"
  | "figmaToken"
  | "linearApiKey"
  | "googleAccessToken"
  | "googleRefreshToken"
  | "gitlabPat"
  | "npmToken"
  | "resendKey"
  | "anthropicKey"
  | "openaiKey"
  | "openaiLegacyKey"
  | "authorizationHeader"
  | "bearerToken"
  | "jwt";

export type SecretPattern = {
  readonly label: SecretPatternLabel;

  readonly regex: RegExp;

  readonly replacement: readonly SecretReplacementPart[];
};

export const SECRET_PATTERNS: readonly SecretPattern[] = [
  {
    label: "pemPrivateKeyBlock",
    regex:
      /-----BEGIN(?:[A-Z ]+)?PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]*?-----END(?:[A-Z ]+)?PRIVATE KEY(?: BLOCK)?-----|[^\n]*(?:\n[A-Za-z0-9+/=]+(?=\n|$))*)/g,
    replacement: [{ pemTerminated: true }],
  },

  {
    label: "urlUserinfoCredential",
    regex: /\b([a-z][a-z0-9+.-]{0,15}:\/\/)[^\s/:@?#]*:[^\s/@?#]+@/gi,
    replacement: [{ group: 0 }, marker("url_credentials"), "@"],
  },

  {
    label: "stripeKey",
    regex: /\b((?:sk|rk|pk)_(?:live|test))_[A-Za-z0-9]{8,}/g,
    replacement: [REDACTION_MARKER_PREFIX, { group: 0 }, "]"],
  },

  {
    label: "stripeWebhookSecret",
    regex: /\bwhsec_[A-Za-z0-9]{8,}/g,
    replacement: [marker("whsec")],
  },

  {
    label: "githubToken",
    regex: /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
    replacement: [REDACTION_MARKER_PREFIX, { matchPrefix: 3 }, "]"],
  },

  {
    label: "githubFineGrainedPat",
    regex: /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
    replacement: [marker("github_pat")],
  },

  {
    label: "awsAccessKeyId",
    regex: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
    replacement: [marker("aws_akia")],
  },

  {
    label: "googleApiKey",
    regex: /\bAIza[A-Za-z0-9_-]{35}\b/g,
    replacement: [marker("google_api_key")],
  },

  {
    label: "slackToken",
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g,
    replacement: [marker("slack_token")],
  },

  {
    label: "huggingFaceToken",
    regex: /\bhf_[A-Za-z0-9]{20,}/g,
    replacement: [marker("huggingface")],
  },

  {
    label: "groqKey",
    regex: /\bgsk_[A-Za-z0-9]{20,}/g,
    replacement: [marker("groq")],
  },

  {
    label: "sendGridKey",
    regex: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
    replacement: [marker("sendgrid")],
  },

  {
    label: "databricksToken",
    regex: /\bdapi[a-fA-F0-9]{32,}/g,
    replacement: [marker("databricks")],
  },

  {
    label: "figmaToken",
    regex: /\bfigd_[A-Za-z0-9_-]{20,}/g,
    replacement: [marker("figma")],
  },

  {
    label: "linearApiKey",
    regex: /\blin_api_[A-Za-z0-9]{20,}/g,
    replacement: [marker("linear")],
  },

  {
    label: "googleAccessToken",
    regex: /\bya29\.[A-Za-z0-9._~+-]{10,}/g,
    replacement: [marker("google_oauth_token")],
  },

  {
    label: "googleRefreshToken",
    regex: /\b1\/\/[A-Za-z0-9._~+-]{20,}/g,
    replacement: [marker("google_refresh_token")],
  },

  {
    label: "gitlabPat",
    regex: /\bglpat-[A-Za-z0-9_-]{20,}/g,
    replacement: [marker("gitlab_pat")],
  },

  {
    label: "npmToken",
    regex: /\bnpm_[A-Za-z0-9]{20,}/g,
    replacement: [marker("npm")],
  },

  {
    label: "resendKey",
    regex:
      /\bre_(?:(?=[A-Za-z0-9_]*[0-9])(?=[A-Za-z0-9_]*[A-Z])[A-Za-z0-9_]{10,}|[A-Za-z0-9]{20,})/g,
    replacement: [marker("resend")],
  },

  {
    label: "anthropicKey",
    regex: /\bsk-ant-[A-Za-z0-9_-]{32,}/g,
    replacement: [marker("sk-ant")],
  },
  {
    label: "openaiKey",
    regex: /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{32,}/g,
    replacement: [marker("sk-openai")],
  },
  {
    label: "openaiLegacyKey",
    regex: /\bsk-[A-Za-z0-9]{32,}/g,
    replacement: [marker("sk")],
  },

  {
    label: "authorizationHeader",
    regex: /\b(Authorization\s*:\s*)([A-Za-z]+\s+)?([A-Za-z0-9._~+/=-]{16,})/gi,

    replacement: [{ group: 0 }, { group: 1 }, marker("authorization")],
  },
  {
    label: "bearerToken",

    regex: /\b(Bearer\s+)([A-Za-z0-9._~+/=-]{16,})/gi,
    replacement: [{ group: 0 }, marker("bearer")],
  },

  {
    label: "jwt",
    regex:
      /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*){0,3}/g,
    replacement: [marker("jwt")],
  },
];

export const SECRET_PATTERN_SOURCES: readonly string[] = SECRET_PATTERNS.map(
  (pattern) => pattern.regex.source
);

export const SECRET_PATTERN_LABELS: readonly SecretPatternLabel[] =
  SECRET_PATTERNS.map((pattern) => pattern.label);

export const SECRET_PRETEST =
  /(?:sk|rk|pk)_(?:live|test)_|whsec_|gh[pousr]_|github_pat_|AKIA|ASIA|AIza|xox[baprs]-|ya29\.|1\/\/|glpat-|npm_|re_[A-Za-z0-9_]|sk-[A-Za-z0-9]|Bearer\s|Authorization\s*:|eyJ|-----BEGIN|:\/\/[^\s/@]*:|hf_|gsk_|SG\.|dapi|figd_|lin_api_/i;

export function redactSecrets(value: string): string {
  if (!(value && SECRET_PRETEST.test(value))) {
    return value;
  }
  let out = value;
  for (const { regex, replacement } of SECRET_PATTERNS) {
    regex.lastIndex = 0;
    out = out.replace(regex, (match, ...groups: (string | undefined)[]) =>
      replacement.map((part) => replacementText(part, match, groups)).join("")
    );
  }
  return out;
}

export type SecretReplacementPart =
  | string
  | { group: number }
  | { matchPrefix: number }
  | { pemTerminated: true };

export function pemReplacement(terminated: boolean): string {
  return marker(
    terminated ? "pem_private_key" : "pem_private_key_unterminated"
  );
}

function replacementText(
  part: SecretReplacementPart,
  match: string,
  groups: (string | undefined)[]
): string {
  if (typeof part === "string") {
    return part;
  }
  if ("group" in part) {
    return groups[part.group] ?? "";
  }
  if ("matchPrefix" in part) {
    return match.slice(0, part.matchPrefix);
  }
  return pemReplacement(PEM_TERMINATED_PATTERN.test(match));
}

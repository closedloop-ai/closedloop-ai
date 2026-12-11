/**
 * The canonical answer to "what does a leaked credential look like?" for the
 * TELEMETRY redaction paths — those that scrub secret-shaped tokens out of free
 * text on its way to a diagnostic sink. Do not re-declare this alternation in a
 * consumer; derive from it (ISS-6233). Consumers today:
 *   - `@repo/observability/redact` — `redactSensitiveText`, which feeds the
 *     agentless Datadog HTTP intake body and the structured-console JSON line
 *     (which the Vercel log drain parsed into facets until 2026-10-21).
 *   - `apps/desktop/src/shared/exception-sanitizer` — the desktop exception
 *     path (main + renderer), which blanks a whole field on a match because
 *     what follows a secret marker is unbounded and unparseable.
 *   - `apps/desktop/src/main/collectors/engine/historical-parse-worker-diagnostics`
 *     (ISS-6898) — the historical-parse worker's stderr/diagnostic sink, which
 *     substitutes in place so the surrounding stderr stays diagnosable. It was
 *     an independent hand-rolled copy until ISS-6898 and had drifted seven families
 *     behind. It keeps ONE local rule, `AKIA`/`ASIA`/`AROA`, precisely because
 *     this set deliberately does not carry AWS (see the paragraph below): that
 *     is coverage this set cannot supply, not a re-declaration of one it can.
 *
 * NOT the whole repo's secret vocabulary. `packages/lib/security/redact-secrets`
 * is a separate redactor for a different sink (session-transcript metadata
 * crossing to the cloud DB and UI) with its own labelled `[REDACTED:<label>]`
 * markers and a deliberately different family set. As of ISS-6233 it carries
 * AWS `AKIA`/`ASIA`, Google `AIza`, Stripe `whsec_`, Stripe `rk_`/`pk_`, and the
 * bare `Authorization: <credential>` header form — none of which this set
 * matches.
 *
 * ISS-6799 closed the other direction: `ya29.`, `1//`, `glpat-`, `npm_`, and
 * `re_` used to live only here, and the transcript set now declares its own
 * copies of all five. The two sets were NOT merged — they front different sinks
 * with different over-redaction costs — and four of the five shapes are
 * byte-equivalent.
 *
 * ISS-6992 adjudicated the two remaining differences that ISS-6799 recorded but
 * did not decide. Both were DRIFT, not per-sink judgement, and both are closed
 * here; the reasoning is stated at both pattern lists per that ticket:
 *   - GitHub `ghr_`. This file's `githubToken` read `gh[opsu]_` while the
 *     transcript twin reads `gh[pousr]_`, so a GitHub OAuth REFRESH token was
 *     redacted in a transcript preview and shipped to the Datadog intake, the
 *     log-drain line, and the desktop exception path in clear. No per-sink cost
 *     justifies that: the body class `[A-Za-z0-9_]{20,}` collides with no prose,
 *     so the over-redaction argument that legitimately shapes `re_` below has no
 *     analogue here — an alphabetised `[opsu]` beside a documentation-ordered
 *     `[pousr]` is an un-reconciled copy that lost a member. Now `gh[oprsu]_`.
 *   - Resend `re_`. `resendKey`'s body class was `[A-Za-z0-9]`, which cannot
 *     cross an underscore, so a SEGMENTED key (`re_<seg>_<seg>`) whose first
 *     segment is under 10 chars was not matched HERE and reached all three
 *     telemetry sinks in clear. Widening the body to `[A-Za-z0-9_]` costs this
 *     sink nothing it had not already accepted: the pre-existing 10-char floor
 *     over base62 ALREADY matched `re_evaluation`-style prose, so this sink was
 *     never the one buying prose fidelity, and the widening only extends that
 *     posture to `re_generation_v2`-style prose. Now `re_[A-Za-z0-9_]{10,}`.
 *
 * `re_` still diverges from the transcript twin, deliberately and now in ONE
 * direction only: the transcript copy additionally requires BOTH a digit and an
 * uppercase letter in a body below 20 chars, because a transcript preview is
 * rendered back to the user who wrote it and `re_evaluation` / `re_generation_v2`
 * prose must survive that round trip. So an all-lowercase body between 10 and 19
 * chars is matched HERE and not THERE. That is a real per-sink cost difference
 * and it stays.
 *
 * ISS-6993 added nine families to BOTH sets at once — bare `eyJ` JWTs, PEM
 * private-key blocks, `scheme://user:pass@` URL userinfo, and the `hf_`, `gsk_`,
 * `SG.`, `dapi`, `figd_`, `lin_api_` vendor prefixes. Eight of the nine carry a
 * byte-identical SOURCE STRING in both sets, which is a finding and not a merge:
 * no per-sink cost difference was found for any of them (every body class either
 * excludes `_` or demands a multi-segment shape, so none collides with snake_case
 * prose the way `re_` does), so there was nothing to trade. `urlUserinfoCredential`
 * is the ninth: the transcript copy captures the scheme so it can preserve
 * `scheme://` and the host, which this side has no need to do. The two sets remain
 * separate declarations.
 *
 * FLAGS ARE NOT PART OF THAT EQUIVALENCE, and the difference is universal rather
 * than per-family. This file compiles its whole alternation case-INSENSITIVELY,
 * so every family here also matches at casings its provider never issues; the
 * transcript file compiles each pattern case-SENSITIVELY, by its own stated
 * convention that provider tokens are matched at their documented casing to avoid
 * catching prose. That is true of `ghp_`, `npm_`, and `glpat-` exactly as much as
 * of the families added here — it is a property of the two files' shapes, not a
 * judgement about any one credential — so do not read an identical source string
 * as identical behaviour on a mixed-case input.
 *
 * The divergence list above is prose, but it is no longer the only thing holding
 * the two sets together: `apps/desktop/test/secret-vocabulary-agreement.test.ts`
 * (ISS-6992) fails when a family here has neither a byte-identical transcript
 * twin nor a recorded reason for differing. Reconciling the two sets into ONE
 * declaration is still its own change and still needs a human; never assume a
 * family present in one is covered by the other.
 *
 * Homed at the package root rather than under `src/observability/` on purpose:
 * `exception-sanitizer` is inside the desktop OTel-runtime egress boundary, and
 * `app-otel-runtime-no-egress` (`apps/desktop/scripts/dependency-cruiser.config.cjs`)
 * forbids that boundary from reaching any module path containing
 * "observability". Moving this file under such a path reintroduces that error.
 */

export const SECRET_VALUE_FAMILY_SOURCE = {
  bearerToken: String.raw`bearer\s+[A-Za-z0-9._~+\/-]{12,}=*`,

  jwt: String.raw`eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*){0,3}`,
  googleAccessToken: String.raw`ya29\.[A-Za-z0-9._~+-]{10,}=*`,
  googleRefreshToken: String.raw`1\/\/[A-Za-z0-9._~+-]{20,}=*`,

  sendGridKey: String.raw`SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}`,

  githubFineGrainedPat: "github_pat_[A-Za-z0-9_]{20,}",

  githubToken: "gh[oprsu]_[A-Za-z0-9_]{20,}",
  gitlabPat: "glpat-[A-Za-z0-9_-]{20,}",
  npmToken: "npm_[A-Za-z0-9]{20,}",

  resendKey: "re_[A-Za-z0-9_]{10,}",
  openaiKey: "sk-(?:proj-)?[A-Za-z0-9_-]{6,}",
  stripeKey: "sk_(?:live|test)_[A-Za-z0-9]{6,}",
  slackToken: "xox[baprs]-[A-Za-z0-9-]{10,}",

  huggingFaceToken: "hf_[A-Za-z0-9]{20,}",
  groqKey: "gsk_[A-Za-z0-9]{20,}",

  databricksToken: "dapi[a-fA-F0-9]{32,}",
  figmaToken: "figd_[A-Za-z0-9_-]{20,}",
  linearApiKey: "lin_api_[A-Za-z0-9]{20,}",
} as const;

export type SecretValueFamily = keyof typeof SECRET_VALUE_FAMILY_SOURCE;

export const PEM_PRIVATE_KEY_HEADER_SOURCE =
  "-----BEGIN(?:[A-Z ]+)?PRIVATE KEY(?: BLOCK)?-----";
export const PEM_PRIVATE_KEY_FOOTER_SOURCE =
  "-----END(?:[A-Z ]+)?PRIVATE KEY(?: BLOCK)?-----";

export const PEM_PRIVATE_KEY_BODY_LINE_SOURCE = "[A-Za-z0-9+/=]+";

export const SECRET_VALUE_SELF_ANCHORED_SOURCE = {
  pemPrivateKeyBlock: String.raw`${PEM_PRIVATE_KEY_HEADER_SOURCE}(?:[\s\S]*?${PEM_PRIVATE_KEY_FOOTER_SOURCE}|[^\n]*(?:\n${PEM_PRIVATE_KEY_BODY_LINE_SOURCE}(?=\n|$))*)`,
} as const;

export type SelfAnchoredSecretValueFamily =
  keyof typeof SECRET_VALUE_SELF_ANCHORED_SOURCE;

/**
 * ISS-6993. Self-anchored families whose match has a KNOWN END, so a consumer
 * can substitute the span in place and keep the surrounding text.
 *
 * The distinction is not cosmetic — it decides whether a desktop exception
 * survives. `apps/desktop/src/shared/exception-sanitizer.ts` blanks an ENTIRE
 * field the moment its secret test matches, and reserves that (per its own
 * comment) for values whose extent is "unbounded and unparseable"; bounded
 * values — paths, URLs, emails — are substituted in place so a stack keeps its
 * frame structure. That in-place behaviour is the ISS-6228/ISS-6229 fix.
 *
 * A `scheme://user:pass@` run terminates at its `@`, so it is bounded, and the
 * sanitizer's existing `URL_VALUE_PATTERN` already replaces the whole URL with
 * `[redacted-url]`. Folding this family into the blank-the-field test would have
 * bought that sink NOTHING — the credential was already gone — while costing the
 * on-call engineer every frame in the stack. So it is excluded from
 * {@link UNBOUNDED_SECRET_VALUE_PATTERN} and included in
 * {@link SECRET_VALUE_PATTERN}, which is what the Datadog/console substitution
 * path uses, and where a `redis://:pw@localhost:6379` leaked BEFORE this family
 * existed: that sink had no URL rule at all, so the only thing removing such a
 * credential was `packages/observability/redact.ts`'s email rule incidentally
 * matching `pass@dotted.host`, and it requires a dotted TLD. A bare hostname, an
 * IPv4 literal, and an IPv6 literal all escaped it.
 *
 * ISS-7086 re-checked that claim against this family and found it CLOSED — the
 * alternative below terminates at its `@` and never consults the host, so all
 * three shapes redact. It was closed as a side effect of adding the family, and
 * nothing pinned it: `packages/observability/__tests__/redact.test.ts`, the suite
 * that owns the leaking sink, carried no credentialed-URL case of any kind, and
 * the cases here used only dotted hosts. Both now cover the four host shapes, so
 * a narrowing that reintroduces a host assumption goes red instead of leaking.
 */
export const SECRET_VALUE_BOUNDED_SOURCE = {
  urlUserinfoCredential: String.raw`\b[a-z][a-z0-9+.-]{0,15}:\/\/[^\s\/:@?#]*:[^\s\/@?#]+@`,
} as const;

export type BoundedSecretValueFamily = keyof typeof SECRET_VALUE_BOUNDED_SOURCE;

const WORD_ANCHORED_SECRET_SOURCE = String.raw`\b(?:${Object.values(SECRET_VALUE_FAMILY_SOURCE).join("|")})\b`;

const UNBOUNDED_SECRET_VALUE_SOURCE = `(?:${WORD_ANCHORED_SECRET_SOURCE}|${Object.values(SECRET_VALUE_SELF_ANCHORED_SOURCE).join("|")})`;

const SECRET_VALUE_SOURCE = `(?:${WORD_ANCHORED_SECRET_SOURCE}|${Object.values(SECRET_VALUE_SELF_ANCHORED_SOURCE).join("|")}|${Object.values(SECRET_VALUE_BOUNDED_SOURCE).join("|")})`;

export const SECRET_VALUE_PATTERN = new RegExp(SECRET_VALUE_SOURCE, "i");

export const UNBOUNDED_SECRET_VALUE_PATTERN = new RegExp(
  UNBOUNDED_SECRET_VALUE_SOURCE,
  "i"
);

export const SECRET_VALUE_REPLACE_PATTERN = new RegExp(
  SECRET_VALUE_SOURCE,
  "gi"
);

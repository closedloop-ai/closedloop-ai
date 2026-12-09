export const TRACER_PRELOAD_TOKENS = [
  "-r dd-trace/ci/init",
  "--import dd-trace/register.js",
];

/**
 * ISS-8775 — moved here from `apps/desktop/scripts/node-test-lane-settings.mjs`,
 * which is where it happened to land first. Root build tooling and `apps/api`
 * both need it, and neither should reach into the desktop app for it, so it
 * lives beside the token list it reads and every caller imports it from here.
 *
 * Deliberately narrow: only a dd-trace preload goes, and everything else in
 * `NODE_OPTIONS` (`--max-old-space-size`, load-bearing on some lanes) stays.
 *
 * It matches every Node SPELLING of that preload, not just the exact token text
 * CI exports: `--require=dd-trace/ci/init` and `--import=dd-trace/register.js`
 * are the same instruction to Node, and a literal-substring strip left both in
 * place — so a lane that wrote the equals form kept crashing tsc while this
 * helper reported the environment clean (ISS-8775 review, whitlockk).
 *
 * @param {NodeJS.ProcessEnv} env
 * @returns {NodeJS.ProcessEnv} A copy; the caller's env is not mutated.
 */
export function withoutTracerPreload(env) {
  const nodeOptions = env.NODE_OPTIONS;
  if (nodeOptions === undefined || nodeOptions.length === 0) {
    return { ...env };
  }
  let stripped = nodeOptions;
  for (const pattern of TRACER_PRELOAD_PATTERNS) {
    stripped = stripped.replace(pattern, " ");
  }
  stripped = stripped.replace(WHITESPACE_RUN, " ").trim();
  const next = { ...env };
  if (stripped.length > 0) {
    next.NODE_OPTIONS = stripped;
  } else {
    Reflect.deleteProperty(next, "NODE_OPTIONS");
  }
  return next;
}

const WHITESPACE_RUN = /\s+/g;
const REGEX_METACHARACTER = /[.*+?^${}()|[\]\\]/g;

const TRACER_PRELOAD_SPECIFIERS = TRACER_PRELOAD_TOKENS.map((token) =>
  token.slice(token.indexOf(" ") + 1)
);

const TRACER_PRELOAD_PATTERNS = TRACER_PRELOAD_SPECIFIERS.map(
  (specifier) =>
    new RegExp(
      String.raw`(?:^|\s)(?:-r|--require|--import)[\s=]+${specifier.replace(REGEX_METACHARACTER, String.raw`\$&`)}(?=\s|$)`,
      "g"
    )
);

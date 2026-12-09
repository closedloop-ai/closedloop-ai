// @ts-check

export const HERMETIC_GIT_ENV = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_ALLOW_PROTOCOL: "file",
};

export const DESKTOP_TEST_STRICT_ENV = {
  CLOSEDLOOP_DESKTOP_STRICT_BINARY_OVERRIDES: "1",
};

/**
 * Build a child env that is hermetic with respect to git config.
 *
 * `HERMETIC_GIT_ENV` is spread LAST, after `base`, on purpose: hermeticity is
 * the suite's invariant, not a default a caller may override by passing its own
 * `GIT_CONFIG_GLOBAL`. Spreading it first would let an inherited value from the
 * developer's shell win and silently restore the bug.
 *
 * Note that this does NOT strip repo-local config (`.git/config`) — fixtures
 * legitimately set `user.name`/`user.email` there, and must keep doing so, since
 * nulling the global config also removes any global identity they would
 * otherwise have inherited.
 *
 * @param {NodeJS.ProcessEnv} [base] Env to layer onto; defaults to the current
 *   process env, read at call time so callers that mutate `PATH`/`HOME` first
 *   (as several desktop suites do) still have those changes honored.
 * @returns {NodeJS.ProcessEnv}
 */
export function hermeticGitEnv(base = process.env) {
  return { ...base, ...HERMETIC_GIT_ENV };
}

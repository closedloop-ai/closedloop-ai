// @ts-check

import os from "node:os";

/**
 * POSIX signal name → number, for the `128 + n` exit-code convention. Sourced
 * from `os.constants.signals` so it stays complete and platform-correct — the
 * native crash modes the db-host actually dies to (SIGTRAP, SIGSEGV, SIGABRT;
 * see db-host-client.ts) resolve to their real numbers instead of collapsing to
 * a generic `1`, keeping `128 + n` legible for those crashes. A small POSIX
 * fallback covers any signal name absent from `os.constants.signals`; anything
 * still unknown falls back to a generic non-zero code so we never re-raise and
 * never exit 0 on a signal death.
 *
 * @type {Readonly<Record<string, number>>}
 */
const SIGNAL_NUMBERS = Object.freeze({
  SIGHUP: 1,
  SIGINT: 2,
  SIGQUIT: 3,
  SIGTRAP: 5,
  SIGABRT: 6,
  SIGKILL: 9,
  SIGSEGV: 11,
  SIGTERM: 15,
  ...os.constants.signals,
});

const GENERIC_SIGNAL_EXIT_CODE = 1;

/**
 * Derive the launcher's own exit code from a spawned child's exit `(code,
 * signal)`. Never re-raises the signal — a signal death maps to `128 + n` (a
 * normal non-zero exit the recipe reports without a fatal-signal cascade), a
 * clean exit maps to the child's code (default 0).
 *
 * @param {number | null | undefined} code
 * @param {NodeJS.Signals | string | null | undefined} signal
 * @returns {number}
 */
export function resolveLauncherExitCode(code, signal) {
  if (signal) {
    const signalNumber = SIGNAL_NUMBERS[signal];
    return signalNumber ? 128 + signalNumber : GENERIC_SIGNAL_EXIT_CODE;
  }
  return code ?? 0;
}

/**
 * Handle the launcher's Electron-main child exiting. Runs cleanup, then exits
 * the launcher with the conventional status from `resolveLauncherExitCode` —
 * NEVER re-raising a fatal signal on ourselves (see the module header). Extracted
 * so the production exit path is unit-testable without booting Electron; the real
 * `cleanup`/`exit` side effects are injected.
 *
 * @param {number | null | undefined} code
 * @param {NodeJS.Signals | string | null | undefined} signal
 * @param {{ cleanup: () => Promise<void> | void; exit: (status: number) => void; timeoutMs?: number }} io
 * @returns {Promise<void>}
 */
export async function handleElectronExit(code, signal, io) {
  await settleWithin(io.cleanup, io.timeoutMs ?? CLEANUP_TIMEOUT_MS);
  io.exit(resolveLauncherExitCode(code, signal));
}

/**
 * Handle a build-step child exiting. A signal death or a non-zero code exits the
 * launcher with the conventional status (`exit`); a clean `code === 0` calls
 * `resolve()` so the step sequence continues. Never re-raises a fatal signal.
 * Extracted so the build-step exit path is unit-testable without spawning a real
 * child; `exit`/`resolve` are injected.
 *
 * @param {number | null | undefined} code
 * @param {NodeJS.Signals | string | null | undefined} signal
 * @param {{ exit: (status: number) => void; resolve: () => void }} io
 * @returns {void}
 */
export function handleBuildStepExit(code, signal, io) {
  if (signal) {
    io.exit(resolveLauncherExitCode(code, signal));
    return;
  }
  if (code === 0) {
    io.resolve();
    return;
  }
  io.exit(code ?? 1);
}

export const CLEANUP_TIMEOUT_MS = 5000;

/**
 * The launcher's SIGINT/SIGTERM/SIGHUP handler: forward the signal to
 * Electron, close the servers within `timeoutMs`, then exit 0 whether or not
 * they closed. A repeat signal while it is closing exits at once.
 *
 * @param {{ forward: (signal: NodeJS.Signals) => void; cleanup: () => Promise<void> | void; exit: (status: number) => void; timeoutMs?: number }} io
 * @returns {(signal: NodeJS.Signals) => Promise<void>}
 */
export function createSignalShutdown(io) {
  let closing = false;
  return async (signal) => {
    if (closing) {
      io.exit(0);
      return;
    }
    closing = true;
    io.forward(signal);
    await settleWithin(io.cleanup, io.timeoutMs ?? CLEANUP_TIMEOUT_MS);
    io.exit(0);
  };
}

/**
 * Runs `cleanup` and resolves when it settles or `timeoutMs` passes, whichever
 * comes first; a cleanup that throws counts as settled.
 *
 * @param {() => Promise<void> | void} cleanup
 * @param {number} timeoutMs
 * @returns {Promise<void>}
 */
async function settleWithin(cleanup, timeoutMs) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  const settled = Promise.resolve()
    .then(cleanup)
    .catch(() => undefined);
  try {
    await Promise.race([settled, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

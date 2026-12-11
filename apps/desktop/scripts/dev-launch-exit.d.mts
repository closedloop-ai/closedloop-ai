/**
 * Type declarations for `dev-launch-exit.mjs` (ISS-4474 — dev-launcher exit
 * containment). The launcher is plain ESM JavaScript, so this sidecar is what
 * lets the typechecked `test/` project consume it without `allowJs`. Keep the
 * signatures in step with the `@ts-check` JSDoc on the implementation.
 */

export function resolveLauncherExitCode(
  code: number | null | undefined,
  signal: NodeJS.Signals | string | null | undefined
): number;

export function handleElectronExit(
  code: number | null | undefined,
  signal: NodeJS.Signals | string | null | undefined,
  io: {
    cleanup: () => Promise<void> | void;
    exit: (status: number) => void;
    timeoutMs?: number;
  }
): Promise<void>;

export function handleBuildStepExit(
  code: number | null | undefined,
  signal: NodeJS.Signals | string | null | undefined,
  io: {
    exit: (status: number) => void;
    resolve: () => void;
  }
): void;

export const CLEANUP_TIMEOUT_MS: number;

export function createSignalShutdown(io: {
  forward: (signal: NodeJS.Signals) => void;
  cleanup: () => Promise<void> | void;
  exit: (status: number) => void;
  timeoutMs?: number;
}): (signal: NodeJS.Signals) => Promise<void>;

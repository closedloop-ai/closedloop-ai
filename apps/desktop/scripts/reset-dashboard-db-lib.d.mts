/**
 * Type declarations for `reset-dashboard-db-lib.mjs` (ISS-5303 — tooling
 * coverage reach). The lib is plain ESM JavaScript, so this sidecar is what lets
 * the typechecked `test/` project consume it without `allowJs`. Keep the
 * signatures in step with the `@ts-check` JSDoc on the implementation.
 */

export declare const APP_NAME: "Closedloop";

export declare const DB_DIR: "agent-dashboard.pgdata";

export declare function dashboardDbPath(
  platformName?: string,
  env?: NodeJS.ProcessEnv,
  home?: string
): string;

export declare function removeAll(
  dbPath: string,
  log?: (message: string) => void
): void;

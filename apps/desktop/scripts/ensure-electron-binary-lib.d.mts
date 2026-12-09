/**
 * Type declarations for `ensure-electron-binary-lib.mjs` (ISS-5303 — tooling
 * coverage reach). The lib is plain ESM JavaScript, so this sidecar is what lets
 * the typechecked `test/` project consume it without `allowJs`. Keep the
 * signatures in step with the `@ts-check` JSDoc on the implementation.
 */
export declare const ELECTRON_PLATFORM_PATHS: Readonly<
  Record<string, string | undefined>
>;

export declare function getPlatformPath(platform: string): string;

export type RosettaProbeSpawn = (
  command: string,
  args: string[],
  options: { encoding: "utf8" }
) => { status: number | null; stdout: string };

export declare function detectRosettaTranslation(
  spawn?: RosettaProbeSpawn
): boolean;

export type ArchHost = {
  platform: string;
  arch: string;
  isRosettaTranslated: () => boolean;
};

export declare function defaultArchHost(): ArchHost;

export declare function getArch(
  platform: string,
  env?: NodeJS.ProcessEnv,
  host?: ArchHost
): string;

export type DownloadRetryBudget = {
  attempts: number;
  delaySeconds: number;
  retryMaxTimeSeconds: number;
  connectTimeoutSeconds: number;
};

export declare const TARGET_OUTAGE_SECONDS: number;

export declare const DOWNLOAD_RETRY: Readonly<DownloadRetryBudget>;

export declare function buildDownloadArgs(
  zipPath: string,
  downloadUrl: string,
  retry?: DownloadRetryBudget
): string[];

export declare function retryWindowSeconds(
  retry?: Pick<
    DownloadRetryBudget,
    "attempts" | "delaySeconds" | "retryMaxTimeSeconds"
  >
): number;

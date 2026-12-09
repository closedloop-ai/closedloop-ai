import { RdsCaBundleStatus } from "./rds-ca-status.js";

export function statusExitCode(status: RdsCaBundleStatus): number {
  if (status === RdsCaBundleStatus.Match) {
    return 0;
  }
  if (status === RdsCaBundleStatus.Drift) {
    return 2;
  }
  return 1;
}

export function readStatusJsonPath(argv: string[]): string | undefined {
  const index = argv.indexOf("--status-json");
  if (index === -1) {
    return undefined;
  }
  const path = argv[index + 1];
  if (!path) {
    throw new Error("--status-json requires an output path");
  }
  return path;
}

export function shouldCheck(argv: string[]): boolean {
  return argv.includes("--check");
}

export function shouldRunMain(argv: string[]): boolean {
  return argv[1]?.endsWith("generate-rds-ca-bundle.ts") ?? false;
}

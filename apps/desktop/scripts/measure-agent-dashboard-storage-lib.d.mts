export declare const USER_DATA_FLAG: "--user-data";

export declare const AGENT_DASHBOARD_STORAGE_DIRNAME: "agent-dashboard.pgdata";

export declare const AGENT_DASHBOARD_STORAGE_MODE: "sqlite";

export type StorageTarget = {
  mode: string;
  path: string;
};

export type PathMeasurement = {
  bytes: number;
  files: number;
  directories: number;
};

export type StorageMeasurement = PathMeasurement & {
  mode: string;
  path: string;
  exists: boolean;
};

export declare function parseUserDataArg(
  argv: readonly string[]
): string | null;

export declare function measurePath(targetPath: string): PathMeasurement;

export declare function measureExistingDirectory(
  target: StorageTarget
): StorageMeasurement;

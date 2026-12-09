import path from "node:path";

const REDIRECTED_LOG_DIR_NAME = "logs";

export type MainLogLocationInput = {
  userDataPath: string;
  appDataPath: string;
  appName: string;
};

export const DesktopProfileKind = {
  Default: "default",
  Redirected: "redirected",
} as const;
export type DesktopProfileKind =
  (typeof DesktopProfileKind)[keyof typeof DesktopProfileKind];

export function resolveDesktopProfileKind(
  input: MainLogLocationInput
): DesktopProfileKind {
  const defaultUserDataPath = path.join(input.appDataPath, input.appName);
  return path.resolve(input.userDataPath) === path.resolve(defaultUserDataPath)
    ? DesktopProfileKind.Default
    : DesktopProfileKind.Redirected;
}

export function resolveMainLogDirectory(
  input: MainLogLocationInput
): string | null {
  if (resolveDesktopProfileKind(input) === DesktopProfileKind.Default) {
    return null;
  }
  return path.join(path.resolve(input.userDataPath), REDIRECTED_LOG_DIR_NAME);
}

export type DesktopBootIdentityInput = MainLogLocationInput & {
  buildAppVersion: string;
  buildCommitHash: string;
  electronVersion: string;
  logFilePath: string;
};

export function formatDesktopBootLine(input: DesktopBootIdentityInput): string {
  const commit = input.buildCommitHash.slice(0, 7) || "unknown";
  const version = input.buildAppVersion || "unknown";
  return `Desktop boot starting version=${version} commit=${commit} electron=${input.electronVersion} profile=${resolveDesktopProfileKind(input)} log=${input.logFilePath}`;
}

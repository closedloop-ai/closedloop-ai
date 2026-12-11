export const ServiceManagerKind = {
  Homebrew: "homebrew",
  Launchd: "launchd",
  Systemd: "systemd",
} as const;
export type ServiceManagerKind =
  (typeof ServiceManagerKind)[keyof typeof ServiceManagerKind];

export type ServiceState = {
  kind: ServiceManagerKind;
  installed: boolean;
  running: boolean;
  pid: number | null;
};

export type ServiceManager = {
  kind: ServiceManagerKind;
  ensureRunning(): Promise<void>;
  stop(): Promise<void>;
  read(): Promise<ServiceState>;
};

export type ServiceProgram = {
  nodePath: string;
  cliPath: string;
  dataDirOverride: string | undefined;
};

export const SERVICE_RESTART_DELAY_SECONDS = 30;

export const SERVICE_PATH = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

export function requireSuccess(
  action: string,
  result: { status: number; stderr: string }
): void {
  if (result.status !== 0) {
    throw new Error(
      `${action} exited ${result.status}: ${result.stderr.trim()}`
    );
  }
}

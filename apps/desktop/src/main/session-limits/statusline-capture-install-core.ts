export type StatusLineEntry = {
  type?: string;
  command?: string;
  [key: string]: unknown;
};

export const STATUSLINE_SCRIPT_FILENAME = "statusline-capture.js";

export function isOurStatusLineEntry(entry: unknown): boolean {
  if (!entry || typeof entry !== "object") {
    return false;
  }
  const command = (entry as StatusLineEntry).command;
  if (typeof command !== "string") {
    return false;
  }
  const f = STATUSLINE_SCRIPT_FILENAME;
  return (
    command.includes(`/${f}"`) ||
    command.includes(`/${f} `) ||
    command.endsWith(`/${f}`) ||
    command.includes(`\\${f}"`) ||
    command.includes(`\\${f} `) ||
    command.endsWith(`\\${f}`)
  );
}

export function statusLineCommandOf(entry: unknown): string | null {
  if (!entry || typeof entry !== "object") {
    return null;
  }
  const command = (entry as StatusLineEntry).command;
  return typeof command === "string" && command.length > 0 ? command : null;
}

export function buildOurStatusLineEntry(ourCommand: string): StatusLineEntry {
  return { type: "command", command: ourCommand };
}

export type PlanInstallInput = {
  settings: Record<string, unknown>;
  storedBackup: StatusLineEntry | null;
  ourCommand: string;
};

export type PlanInstallResult = {
  nextSettings: Record<string, unknown>;
  backupToStore: StatusLineEntry | null;
  wrappedCommand: string | null;
};

export function planInstall(input: PlanInstallInput): PlanInstallResult {
  const current = input.settings.statusLine;
  const alreadyOurs = isOurStatusLineEntry(current);

  const backupToStore = alreadyOurs
    ? input.storedBackup
    : ((current as StatusLineEntry | undefined) ?? null);
  const wrappedCommand = statusLineCommandOf(backupToStore);

  return {
    nextSettings: {
      ...input.settings,
      statusLine: buildOurStatusLineEntry(input.ourCommand),
    },
    backupToStore,
    wrappedCommand,
  };
}

export type PlanUninstallInput = {
  settings: Record<string, unknown>;
  storedBackup: StatusLineEntry | null;
};

export type PlanUninstallResult = {
  nextSettings: Record<string, unknown>;
  removed: boolean;
};

export function planUninstall(input: PlanUninstallInput): PlanUninstallResult {
  const current = input.settings.statusLine;
  if (!isOurStatusLineEntry(current)) {
    return { nextSettings: input.settings, removed: false };
  }

  if (input.storedBackup === null) {
    const { statusLine: _removed, ...rest } = input.settings;
    return { nextSettings: rest, removed: true };
  }
  return {
    nextSettings: { ...input.settings, statusLine: input.storedBackup },
    removed: true,
  };
}

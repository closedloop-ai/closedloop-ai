import { spawn } from "node:child_process";

export type BrowserEnvironmentInput = {
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
};

const SSH_ENV_KEYS = ["SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"] as const;

export function canOpenBrowser(
  input: BrowserEnvironmentInput = {
    platform: process.platform,
    env: process.env,
  }
): boolean {
  if (SSH_ENV_KEYS.some((key) => Boolean(input.env[key]))) {
    return false;
  }
  if (input.platform === "darwin") {
    return true;
  }
  if (input.platform === "linux") {
    return Boolean(input.env.DISPLAY || input.env.WAYLAND_DISPLAY);
  }
  return false;
}

export function openBrowser(
  url: string,
  platform: NodeJS.Platform = process.platform
): Promise<boolean> {
  const opener = platform === "darwin" ? "open" : "xdg-open";
  return new Promise((resolve) => {
    try {
      const child = spawn(opener, [url], {
        detached: true,
        stdio: "ignore",
      });
      child.once("error", () => resolve(false));
      child.once("spawn", () => {
        child.unref();
        resolve(true);
      });
    } catch {
      resolve(false);
    }
  });
}

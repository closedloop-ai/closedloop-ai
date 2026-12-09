import os from "node:os";
import path from "node:path";

const LEADING_TILDE = /^~(?=\/)/;

export function getGrokHome(): string {
  const raw = process.env.GROK_HOME;
  if (raw?.trim()) {
    return raw.trim().replace(LEADING_TILDE, os.homedir());
  }
  return path.join(os.homedir(), ".grok");
}

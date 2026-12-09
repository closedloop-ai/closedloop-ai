import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { UsageApiService } from "./usage-api-service.js";
import {
  readUsageAccessToken,
  type UsageCredentialDeps,
} from "./usage-credential.js";

function realCredentialDeps(): UsageCredentialDeps {
  return {
    env: process.env,
    homeDir: homedir(),
    readFileText: (path: string): string | null => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return null;
      }
    },
    joinPath: (...segments: string[]): string => join(...segments),
    now: () => Date.now(),
  };
}

export function createUsageApiService(options: {
  isEnabled: () => boolean;
}): UsageApiService {
  return new UsageApiService({
    isEnabled: options.isEnabled,
    client: {
      readAccessToken: () => readUsageAccessToken(realCredentialDeps()),
      nowIso: () => new Date().toISOString(),
    },
  });
}

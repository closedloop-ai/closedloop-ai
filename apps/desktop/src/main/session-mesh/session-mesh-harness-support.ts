import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { FeatureAssignmentDelivery } from "@repo/api/src/types/feature-assignment-delivery";
import {
  type BinaryName,
  getShellPath,
  resolveBinaryFromLoginShell,
} from "../../server/shell-path.js";
import { readDesktopMainFeatureFlagAssignment } from "../auth/desktop-feature-flag-assignment.js";
import { isGrokSessionCollectionEnabled } from "../settings/grok-collection-flag.js";

export const VERSION = /(?:^|\s)(\d+)\.(\d+)\.(\d+)(?:\s|$)/;
const run = promisify(execFile);

export function supportsSessionMeshAsyncHooks(
  harness: "claude" | "codex",
  version: string
): boolean {
  const parsed = VERSION.exec(version);
  if (!parsed) {
    return false;
  }
  const [major, minor, patch] = parsed.slice(1).map(Number);
  if (harness === "claude") {
    return major === 2 && (minor > 1 || (minor === 1 && patch >= 267));
  }
  return major === 0 && (minor > 156 || (minor === 156 && patch >= 1));
}

export function supportsSessionMeshGrokHooks(version: string): boolean {
  const parsed = VERSION.exec(version);
  if (!parsed) {
    return false;
  }
  const [major, minor, patch] = parsed.slice(1).map(Number);
  return major === 1 && (minor > 0 || patch >= 70);
}

export function supportsSessionMeshIdleWake(version: string): boolean {
  const parsed = VERSION.exec(version);
  if (!parsed) {
    return false;
  }
  const [major, minor, patch] = parsed.slice(1).map(Number);
  return major === 2 && (minor > 1 || (minor === 1 && patch >= 319));
}

export type SessionMeshHarnessSupport = {
  claude?: boolean;
  codex?: boolean;
  claudeWake?: boolean;
  grok?: boolean;
};

export async function detectSessionMeshHarnessSupport(): Promise<SessionMeshHarnessSupport> {
  const shellPath = await getShellPath();
  const version = async (binaryName: BinaryName): Promise<string | null> => {
    try {
      const binary = await resolveBinaryFromLoginShell(binaryName);
      if (
        binary.source === "fallback" ||
        binary.source === "override_invalid"
      ) {
        return null;
      }
      const result = await run(binary.path, ["--version"], {
        env: { ...process.env, PATH: shellPath },
        timeout: 2000,
        maxBuffer: 16_384,
      });
      return result.stdout;
    } catch {
      return null;
    }
  };
  const grokEnabled = isGrokSessionCollectionEnabled();
  const grokKnown =
    grokEnabled ||
    readDesktopMainFeatureFlagAssignment()?.delivery ===
      FeatureAssignmentDelivery.Assigned;
  const [claude, codex, grok] = await Promise.all([
    version("claude"),
    version("codex"),
    grokEnabled ? version("grok") : null,
  ]);
  const claudeSupported = verdict(claude, (read) =>
    supportsSessionMeshAsyncHooks("claude", read)
  );
  const claudeWake =
    claudeSupported === true
      ? verdict(claude, supportsSessionMeshIdleWake)
      : claudeSupported;
  const codexSupported = verdict(codex, (read) =>
    supportsSessionMeshAsyncHooks("codex", read)
  );
  const grokSupported = grokEnabled
    ? verdict(grok, supportsSessionMeshGrokHooks)
    : false;
  return {
    ...(claudeSupported === undefined ? {} : { claude: claudeSupported }),
    ...(claudeWake === undefined ? {} : { claudeWake }),
    ...(codexSupported === undefined ? {} : { codex: codexSupported }),
    ...(grokKnown && grokSupported !== undefined
      ? { grok: grokSupported }
      : {}),
  };
}

function verdict(
  output: string | null,
  supports: (version: string) => boolean
): boolean | undefined {
  return output !== null && VERSION.test(output) ? supports(output) : undefined;
}

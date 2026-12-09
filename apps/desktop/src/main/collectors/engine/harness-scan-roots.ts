import { Harness, HarnessValues } from "@repo/lib/harness/types";
import { isGrokSessionCollectionEnabled } from "../../settings/grok-collection-flag.js";
import { getProjectsDir } from "../claude/claude-home.js";
import {
  getCodexArchivedDir,
  getCodexSessionsDir,
} from "../codex/codex-home.js";
import {
  getCopilotCliSessionStateDir,
  getVscodeWorkspaceStorageDir,
} from "../copilot/copilot-home.js";
import { getCursorProjectsDir } from "../cursor/cursor-home.js";
import { getGrokSessionsDir } from "../grok/grok-home.js";
import { getOpenCodeHome } from "../opencode/opencode-home.js";
import type { HarnessScanRoot } from "./file-access-probe.js";

const HARNESS_ROOT_RESOLVERS: Record<Harness, () => string[]> = {
  [Harness.Claude]: () => [getProjectsDir()],
  [Harness.Codex]: () => [getCodexSessionsDir(), getCodexArchivedDir()],
  [Harness.Cursor]: () => [getCursorProjectsDir()],
  [Harness.Copilot]: () => [
    getCopilotCliSessionStateDir(),
    getVscodeWorkspaceStorageDir(),
  ],
  [Harness.OpenCode]: () => [getOpenCodeHome()],
  [Harness.Grok]: () =>
    isGrokSessionCollectionEnabled() ? [getGrokSessionsDir()] : [],
};

export function harnessScanRoots(
  isEnabled: (harness: Harness) => boolean = () => true
): HarnessScanRoot[] {
  return HarnessValues.filter((harness) => isEnabled(harness)).map(
    (harness) => ({ harness, roots: HARNESS_ROOT_RESOLVERS[harness]() })
  );
}

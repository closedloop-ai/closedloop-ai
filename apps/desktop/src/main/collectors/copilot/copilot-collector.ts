import path from "node:path";
import type { FileHarnessCollector, NormalizedSession } from "../types.js";
import {
  getCopilotCliSessionStateDir,
  getVscodeWorkspaceStorageDir,
  listChatSessionFiles,
  listCliEventFiles,
  readWorkspacePathFromHashDir,
} from "./copilot-home.js";
import {
  parseChatSessionFileGated,
  parseCliEventFile,
} from "./copilot-parser.js";

function workspacePathFromChatFilePath(filePath: string): string | null {
  const chatDir = path.dirname(filePath);
  const hashPath = path.dirname(chatDir);
  return readWorkspacePathFromHashDir(hashPath);
}

function sessionIdFromCliFilePath(filePath: string): string {
  return path.basename(path.dirname(filePath));
}

export function createCopilotCollector(): FileHarnessCollector {
  return {
    key: "copilot",
    cacheName: "copilot",

    watchRoots(): string[] {
      return [
        getVscodeWorkspaceStorageDir(),
        getCopilotCliSessionStateDir(),
      ].filter((root) => root.length > 0);
    },

    watchMatch(filename: string): boolean {
      return filename.endsWith(".json") || filename.endsWith(".jsonl");
    },

    listSources(): string[] {
      const chat = listChatSessionFiles().map((f) => f.filePath);
      const cli = listCliEventFiles().map((f) => f.filePath);
      return [...chat, ...cli];
    },

    async parse(filePath: string): Promise<NormalizedSession[]> {
      const chatFiles = listChatSessionFiles();
      const cliFiles = listCliEventFiles();

      const chatMatch = chatFiles.find((f) => f.filePath === filePath);
      if (chatMatch) {
        const session = await parseChatSessionFileGated(
          filePath,
          chatMatch.workspacePath
        );
        return session ? [session] : [];
      }

      const cliMatch = cliFiles.find((f) => f.filePath === filePath);
      if (cliMatch) {
        const session = await parseCliEventFile(filePath, cliMatch.sessionId);
        return session ? [session] : [];
      }

      if (filePath.endsWith(".json")) {
        const workspacePath = workspacePathFromChatFilePath(filePath);
        const session = await parseChatSessionFileGated(
          filePath,
          workspacePath
        );
        return session ? [session] : [];
      }
      if (filePath.endsWith(".jsonl")) {
        const sessionId = sessionIdFromCliFilePath(filePath);
        const session = await parseCliEventFile(filePath, sessionId);
        return session ? [session] : [];
      }

      return [];
    },
    sessionIdForSource(source: string): string | null {
      if (source.endsWith(".jsonl")) {
        return `copilot-cli-${sessionIdFromCliFilePath(source)}`;
      }
      return null;
    },
  };
}

import type { FileHarnessCollector, NormalizedSession } from "../types.js";
import {
  getCursorProjectsDir,
  listAllTranscriptFiles,
  sessionIdFromTranscriptPath,
} from "./cursor-home.js";
import { parseTranscriptFile } from "./cursor-parser.js";

export function createCursorCollector(): FileHarnessCollector {
  return {
    key: "cursor",
    cacheName: "cursor",
    watchRoots(): string[] {
      return [getCursorProjectsDir()];
    },
    watchMatch(filename: string): boolean {
      return filename.endsWith(".jsonl");
    },
    listSources(): string[] {
      return listAllTranscriptFiles();
    },
    async parse(filePath: string): Promise<NormalizedSession[]> {
      const s = await parseTranscriptFile(filePath);
      return s ? [s] : [];
    },
    sessionIdForSource(source: string): string | null {
      return sessionIdFromTranscriptPath(source);
    },
  };
}

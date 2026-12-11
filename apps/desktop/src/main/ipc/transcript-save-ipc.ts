import { createWriteStream } from "node:fs";
import { mkdtemp, open, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { z } from "zod";
import {
  TRANSCRIPT_SAVE_CHANNEL,
  TranscriptSaveResult,
} from "../../shared/transcript-read-contract.js";
import { APP_RENDERER_HOST, APP_SCHEME } from "../app-scheme.js";
import {
  resolveCachedTranscriptFile,
  transcriptCacheFileFromPathname,
} from "../transcript/transcript-read-cache.js";

const requestSchema = z.object({ url: z.url() }).strict();

export function registerTranscriptSaveIpcHandler(
  ipcMain: {
    handle: (
      channel: typeof TRANSCRIPT_SAVE_CHANNEL,
      handle: SaveHandler
    ) => void;
  },
  deps: {
    cacheDir: string;
    isTrustedSender: (sender: WebContents) => boolean;
    chooseDestination: (sender: WebContents) => Promise<string | undefined>;
  }
): void {
  ipcMain.handle(TRANSCRIPT_SAVE_CHANNEL, async (event, payload) => {
    if (!deps.isTrustedSender(event.sender)) {
      throw new Error("untrusted sender");
    }
    const { url } = requestSchema.parse(payload);
    const source = new URL(url);
    if (
      source.protocol !== `${APP_SCHEME}:` ||
      source.host !== APP_RENDERER_HOST ||
      source.search ||
      source.hash ||
      source.username ||
      source.password ||
      !transcriptCacheFileFromPathname(source.pathname)
    ) {
      throw new Error("Invalid transcript cache URL");
    }
    const cached = resolveCachedTranscriptFile(deps.cacheDir, source.pathname);
    const handle = cached && (await openCachedFile(cached.filePath));
    if (!handle) {
      return TranscriptSaveResult.CacheMiss;
    }
    try {
      const destination = await deps.chooseDestination(event.sender);
      if (destination) {
        await saveFromHandle(handle, destination);
      }
      return TranscriptSaveResult.Finished;
    } finally {
      await handle.close();
    }
  });
}

type SaveHandler = (
  event: IpcMainInvokeEvent,
  payload: unknown
) => Promise<TranscriptSaveResult>;

const missingFile = z.object({ code: z.literal("ENOENT") });

async function openCachedFile(path: string) {
  try {
    return await open(path, "r");
  } catch (error) {
    if (missingFile.safeParse(error).success) {
      return null;
    }
    throw error;
  }
}

async function saveFromHandle(
  handle: Awaited<ReturnType<typeof open>>,
  destination: string
): Promise<void> {
  const directory = await mkdtemp(join(dirname(destination), ".transcript-"));
  try {
    const staged = join(directory, "transcript.jsonl");
    await pipeline(
      handle.createReadStream({ autoClose: false }),
      createWriteStream(staged, { flags: "wx", mode: 0o600 })
    );
    await rename(staged, destination);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

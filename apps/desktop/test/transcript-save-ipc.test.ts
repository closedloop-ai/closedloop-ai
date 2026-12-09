import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { expect, it, vi } from "vitest";
import { registerTranscriptSaveIpcHandler } from "../src/main/ipc/transcript-save-ipc.js";
import { buildTranscriptAppUrl } from "../src/main/transcript/transcript-read-cache.js";
import {
  TRANSCRIPT_SAVE_CHANNEL,
  TranscriptSaveResult,
} from "../src/shared/transcript-read-contract.js";

const SHA = "a".repeat(64);
const TRANSCRIPT_BYTES = '{"message":"synthetic full source"}\nextra bytes';

it("saves the exact cached bytes from the trusted renderer and preserves an existing file on cancel", async () => {
  const root = await mkdtemp(join(tmpdir(), "transcript-save-"));
  try {
    const sourcePath = join(root, `${SHA}.jsonl`);
    const destination = join(root, "saved.jsonl");
    const chooseDestination = vi
      .fn()
      .mockResolvedValueOnce(destination)
      .mockResolvedValueOnce(undefined);
    const { invoke, event, channel } = register(root, chooseDestination);
    expect(channel).toBe(TRANSCRIPT_SAVE_CHANNEL);
    await writeFile(sourcePath, TRANSCRIPT_BYTES);

    await expect(
      invoke(event, { url: buildTranscriptAppUrl(SHA) })
    ).resolves.toBe(TranscriptSaveResult.Finished);
    expect(await readFile(destination, "utf8")).toBe(TRANSCRIPT_BYTES);
    await writeFile(sourcePath, "replacement bytes");
    await invoke(event, { url: buildTranscriptAppUrl(SHA) });
    expect(await readFile(destination, "utf8")).toBe(TRANSCRIPT_BYTES);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("refuses renderer URLs outside the transcript cache and untrusted senders", async () => {
  const destination = vi.fn();
  const { invoke, event } = register(tmpdir(), destination);
  await expect(
    invoke(event, { url: "https://example.test/file.jsonl" })
  ).rejects.toThrow("Invalid transcript cache URL");
  await expect(
    invoke(event, { url: "app://renderer/other.jsonl" })
  ).rejects.toThrow("Invalid transcript cache URL");
  await expect(
    invoke(
      { ...event, sender: {} as WebContents },
      { url: buildTranscriptAppUrl(SHA) }
    )
  ).rejects.toThrow("untrusted sender");
  expect(destination).not.toHaveBeenCalled();
});

it("returns a cache miss before opening a dialog for an evicted transcript", async () => {
  const root = await mkdtemp(join(tmpdir(), "transcript-save-"));
  try {
    const destination = vi.fn();
    const { invoke, event } = register(root, destination);
    await expect(
      invoke(event, { url: buildTranscriptAppUrl(SHA) })
    ).resolves.toBe(TranscriptSaveResult.CacheMiss);
    expect(destination).not.toHaveBeenCalled();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function register(
  cacheDir: string,
  chooseDestination: () => Promise<string | undefined>
) {
  const handle =
    vi.fn<Parameters<typeof registerTranscriptSaveIpcHandler>[0]["handle"]>();
  const sender = {} as WebContents;
  const event = { sender } as IpcMainInvokeEvent;
  registerTranscriptSaveIpcHandler(
    { handle },
    {
      cacheDir,
      chooseDestination,
      isTrustedSender: (candidate) => candidate === sender,
    }
  );
  const [channel, invoke] = handle.mock.calls[0];
  return { channel, invoke, event };
}

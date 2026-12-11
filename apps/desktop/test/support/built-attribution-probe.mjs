import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

const mainDir = process.argv[2];
if (!mainDir) {
  throw new Error("Pass the built Desktop main directory");
}
const { replayAttribution } = await import(
  pathToFileURL(join(mainDir, "attribution-replay.js")).href
);

const directory = await mkdtemp(join(tmpdir(), "desktop-attribution-dist-"));
try {
  const sessionId = "built-attribution-session";
  const timestamp = "2026-11-03T00:00:00.000Z";
  const transcriptRows = [
    { type: "session_meta", timestamp, payload: { id: sessionId } },
    { type: "turn_context", timestamp, payload: { model: "test-model" } },
    {
      type: "token_usage_record",
      timestamp,
      payload: {
        response_id: "request-1",
        usage: { input_tokens: 12, output_tokens: 3 },
      },
    },
  ];
  const transcript = `${transcriptRows.map((row) => JSON.stringify(row)).join("\n")}\n`;
  const path = join(directory, `rollout-${sessionId}.jsonl`);
  const bytes = Buffer.byteLength(transcript);
  await writeFile(path, transcript);

  const worker = new Worker(join(mainDir, "attribution-worker.js"), {
    workerData: {
      sessionId,
      inputRevision: 1,
      sources: [{ key: "main", path, bytes, harness: "codex" }],
      machineEvidence: [],
    },
  });
  try {
    const [derivation] = await Promise.race([
      once(worker, "message"),
      once(worker, "exit").then(([code]) => {
        throw new Error(
          `Attribution worker exited before replying (code ${code})`
        );
      }),
    ]);
    const output = { replayType: typeof replayAttribution, bytes, derivation };
    process.stdout.write(`${JSON.stringify(output)}\n`);
  } finally {
    await worker.terminate();
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}

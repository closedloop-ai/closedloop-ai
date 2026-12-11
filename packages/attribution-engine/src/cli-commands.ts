import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { z } from "zod";
import { runCorpus } from "./corpus.ts";
import { EdgeKind } from "./graph-model.ts";
import { artifactReference } from "./graph-wire.ts";
import { Harness } from "./model.ts";
import { Remainder } from "./recipient.ts";
import { printArtifact } from "./result-row.ts";
import { decode } from "./transcript-fields.ts";

export type Console = {
  error: (message: string) => void;
  write: (message: string) => void;
};

export async function command(
  args: readonly string[],
  console: Console
): Promise<number> {
  const options = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      out: { type: "string" },
      from: { type: "string" },
      starts: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [name, ...inputs] = options.positionals;
  if (!name || options.values.help) {
    console.write(usage);
    return 0;
  }
  if (name === "run" && inputs.length && options.values.out) {
    await writeRows(inputs, options.values.out, console, options.values.starts);
    return 0;
  }
  if (name === "explain" && inputs[0]) {
    const [session, ...paths] = inputs;
    return explain(
      session,
      paths,
      options.values.from,
      Boolean(options.values.json),
      console,
      options.values.starts
    );
  }
  if (name === "emit-v1" && inputs.length === 3) {
    const [rawHarness, sessionId, path] = inputs;
    const harness = z.enum(Harness).safeParse(rawHarness);
    if (harness.success && sessionId && path) {
      await emitV1(harness.data, sessionId, path, console);
      return 0;
    }
  }
  console.error(usage);
  return 2;
}

async function emitV1(
  harness: Harness,
  sessionId: string,
  path: string,
  console: Console
): Promise<void> {
  const { deriveAttributionFiles } = await import("./session.ts");
  const { buildAttributionResult } = await import("./wire-v1.ts");
  const source = await stat(path);
  if (!source.isFile()) {
    throw new Error("Expected one regular transcript file");
  }
  const derived = await deriveAttributionFiles({
    sources: [{ path, harness, bytes: source.size }],
    machineEvidence: [],
  });
  const extent = derived.coverage[0];
  if (!extent || extent.failed) {
    throw new Error("Attribution source could not be read");
  }
  console.write(
    JSON.stringify(
      buildAttributionResult(derived, {
        sessionId,
        inputRevision: 1,
        extentBytes: extent.consumedBytes,
        unreadSources: Number(extent.unreadBytes > 0),
      })
    )
  );
}

async function writeRows(
  inputs: readonly string[],
  target: string,
  console: Console,
  starts: string | undefined
): Promise<void> {
  const out = resolve(target);
  const temp = await mkdtemp(join(dirname(out), ".attribution-result-"));
  const partial = join(temp, "rows.partial");
  try {
    const rows = runCorpus(inputs, {
      outputPath: out,
      startDirectory: starts ?? localStarts(inputs),
      onProgress: ({
        captures,
        sources,
        readFailures,
        requests,
        malformedLines,
        duplicateRequests,
      }) => {
        console.error(
          `${captures}/${sources} captures, ${requests} requests, ${duplicateRequests} duplicates, ${readFailures} read failures, ${malformedLines} malformed lines`
        );
      },
    });
    await pipeline(
      Readable.from(jsonLines(rows)),
      createWriteStream(partial, { mode: 0o600 })
    );
    await rename(partial, out);
  } finally {
    await rm(temp, { recursive: true });
  }
}

async function* jsonLines(
  rows: AsyncIterable<unknown>
): AsyncGenerator<string> {
  for await (const row of rows) {
    yield `${JSON.stringify(row)}\n`;
  }
}

async function explain(
  session: string,
  paths: readonly string[],
  file: string | undefined,
  asJson: boolean,
  console: Console,
  starts: string | undefined
): Promise<number> {
  const input = paths.length
    ? paths
    : [join(homedir(), ".claude/projects"), join(homedir(), ".codex/sessions")];
  const rows = file
    ? savedRows(file)
    : runCorpus(input, {
        explainCandidates: true,
        session,
        startDirectory: starts ?? localStarts(input),
      });
  let count = 0;
  for await (const raw of rows) {
    const row = explainRow.safeParse(raw).data;
    if (
      row &&
      (row.session_id === session || row.root_session_id === session)
    ) {
      count += 1;
      console.write(asJson ? JSON.stringify(raw) : display(row));
    }
  }
  if (!count) {
    console.error("No priced-unit requests were found for that session.");
    return 1;
  }
  return 0;
}

async function* savedRows(path: string): AsyncGenerator<unknown> {
  const input = createReadStream(path);
  const reader = createInterface({
    input,
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  try {
    for await (const line of reader) {
      yield decode(line);
    }
  } finally {
    reader.close();
    input.destroy();
  }
}

function display(row: z.infer<typeof explainRow>): string {
  const allocations = row.allocations.map(({ basis, reason, units }, index) => {
    const name = row.predicted_destination[index] ?? Remainder.Unknown;
    const amount = unitText(units ?? {});
    const evidence = [basis, reason].filter(Boolean).join(", ");
    return `${name}${amount ? ` ${amount}` : ""} (${evidence})`;
  });
  const parts = Object.entries(row.parts ?? {}).flatMap(([part, units]) => {
    const amount = unitText(units);
    return amount ? [`${part} ${amount}`] : [];
  });
  const candidates =
    row.candidate_evidence?.map(
      ({ artifact, kind, line }) =>
        `candidate=${printArtifact(artifact)} evidence=${kind}@${line}`
    ) ?? [];
  return [
    `${row.request_id} ${row.model ?? "unknown model"} ${row.time ?? "unknown time"}`,
    `${unitText(row.units) || "no measured units"} (${row.carry_reason})`,
    ...(row.unledgered_cache_read_tokens
      ? [`unledgered_cache_read_tokens=${row.unledgered_cache_read_tokens}`]
      : []),
    ...parts,
    ...rebuildLines(row),
    ...allocations,
    ...candidates,
  ].join("\n  ");
}

function rebuildLines(row: z.infer<typeof explainRow>): string[] {
  const rebuild = row.rebuild;
  if (!rebuild) {
    return [];
  }
  return (
    rebuild.allocations?.map(
      ({ recipient, units }) =>
        `cache_rebuild ${"id" in recipient ? printArtifact(recipient) : recipient.kind} ${unitText(units)}`
    ) ?? [`cache_rebuild ${unitText(rebuild.units)}`]
  );
}

function unitText(units: Record<string, number>): string {
  return Object.entries(units)
    .map(([kind, amount]) => `${kind}=${amount}`)
    .join(" ");
}

const unitCounts = z.record(z.string(), z.number().int().nonnegative());
const explainRow = z.object({
  session_id: z.string(),
  root_session_id: z.string(),
  request_id: z.string(),
  model: z.string().optional(),
  time: z.string().optional(),
  carry_reason: z.string(),
  rebuild: z
    .object({
      units: unitCounts,
      allocations: z
        .array(
          z.object({
            recipient: z.union([
              artifactReference,
              z.object({ kind: z.enum(Remainder) }),
            ]),
            units: unitCounts,
          })
        )
        .optional(),
    })
    .optional(),
  unledgered_cache_read_tokens: z.number().int().positive().optional(),
  candidate_evidence: z
    .array(
      z.object({
        artifact: artifactReference,
        kind: z.enum(EdgeKind),
        line: z.number().int().positive(),
      })
    )
    .optional(),
  predicted_destination: z.array(z.string()),
  allocations: z.array(
    z.object({
      basis: z.string().optional(),
      reason: z.string(),
      units: unitCounts.optional(),
    })
  ),
  units: unitCounts,
  parts: z.record(z.string(), unitCounts).optional(),
});

function localStarts(inputs: readonly string[]): string | undefined {
  const defaults = [
    join(homedir(), ".claude/projects"),
    join(homedir(), ".codex/sessions"),
  ];
  return inputs.some((path) => defaults.includes(resolve(path)))
    ? join(homedir(), ".closedloop-ai/session-links.noindex/new")
    : undefined;
}

const usage = [
  "attribution-engine run <transcript dir...> --out <file.jsonl> [--starts <hook record dir>]",
  "attribution-engine emit-v1 <harness> <session-id> <transcript.jsonl>",
  "attribution-engine explain <session> [transcript dir...] [--from <file.jsonl>] [--starts <hook record dir>] [--json]",
].join("\n");

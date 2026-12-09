import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  SESSION_MESH_CAPABILITIES_FILENAME,
  SESSION_MESH_COMMAND_OPERATIONS,
  SESSION_MESH_HANDLER_FILENAME,
  SESSION_MESH_RUNTIME_MARKER,
  SessionMeshCommandPrincipal,
} from "@repo/api/src/types/session-mesh-local";
import { z } from "zod";
import { type MeshRunDeps, runMeshCli } from "../run.js";

const FAKE_HANDLER = `
const fs = require("node:fs");
const path = require("node:path");
const dir = path.dirname(process.argv[1]);
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  const callsFile = path.join(dir, "calls.jsonl");
  const prior = fs.existsSync(callsFile) ? fs.readFileSync(callsFile, "utf8").split("\\n").filter(Boolean).length : 0;
  fs.appendFileSync(callsFile, JSON.stringify({
    argv: process.argv.slice(2),
    cwd: process.cwd(),
    claudeSession: process.env.CLAUDE_CODE_SESSION_ID ?? null,
    input: JSON.parse(input),
  }) + "\\n");
  const responses = JSON.parse(fs.readFileSync(path.join(dir, "responses.json"), "utf8"));
  const response = responses[Math.min(prior, responses.length - 1)];
  // { rawStdout }: write these bytes as they are, as a handler cut off
  // mid-answer or flooding its output would.
  const out = typeof response.rawStdout === "string" ? response.rawStdout : JSON.stringify(response);
  process.stdout.write(out, () => process.exit(response.ok ? 0 : 1));
});
`;

const handlerCall = z.object({
  argv: z.array(z.string()),
  cwd: z.string(),
  claudeSession: z.string().nullable(),
  input: z
    .object({
      operation: z.string(),
      payload: z.record(z.string(), z.unknown()),
    })
    .catchall(z.unknown()),
});
export type HandlerCall = z.infer<typeof handlerCall>;

export type MeshFixture = {
  cwd: string;
  directory: string;
  home: string;
  respond: (...responses: unknown[]) => void;
  calls: () => HandlerCall[];
  run: (
    argv: string[],
    overrides?: Partial<MeshRunDeps>
  ) => ReturnType<typeof runMeshCli>;
  writeCapabilities: (value: unknown) => void;
  writeMarker: (content: string | null) => void;
  cleanup: () => void;
};

export function meshFixture(): MeshFixture {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mesh-cli-")));
  const directory = path.join(root, "session-mesh");
  const home = path.join(root, "home");
  mkdirSync(directory);
  mkdirSync(home);
  writeFileSync(
    path.join(directory, SESSION_MESH_HANDLER_FILENAME),
    FAKE_HANDLER
  );
  const fixture: MeshFixture = {
    cwd: root,
    directory,
    home,
    respond: (...responses) =>
      writeFileSync(
        path.join(directory, "responses.json"),
        JSON.stringify(responses)
      ),
    calls: () => {
      try {
        return readFileSync(path.join(directory, "calls.jsonl"), "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => handlerCall.parse(JSON.parse(line)));
      } catch {
        return [];
      }
    },
    run: (argv, overrides = {}) =>
      runMeshCli(argv, {
        env: { CLAUDE_CODE_SESSION_ID: "session-1" },
        cwd: root,
        platform: "linux",
        homeDir: home,
        toolDirectory: directory,
        execPath: process.execPath,
        version: "9.9.9",
        newKey: () => "key-1",
        pause: () => Promise.resolve(),
        ...overrides,
      }),
    writeCapabilities: (value) =>
      writeFileSync(
        path.join(directory, SESSION_MESH_CAPABILITIES_FILENAME),
        JSON.stringify(value)
      ),
    writeMarker: (content) => {
      const file = path.join(directory, SESSION_MESH_RUNTIME_MARKER);
      if (content === null) {
        rmSync(file, { force: true });
      } else {
        writeFileSync(file, content);
      }
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
  fixture.writeCapabilities({
    schemaVersion: 1,
    operations: [...SESSION_MESH_COMMAND_OPERATIONS],
    principals: [SessionMeshCommandPrincipal.Person],
  });
  fixture.writeMarker(`${process.pid}\nhash\n`);
  fixture.respond({
    ok: true,
    commandResult: {
      agents: [],
      messages: [],
      claims: [],
      roster: [],
      inbox: [],
    },
  });
  return fixture;
}

export function parseJsonOutput(stdout: string): Record<string, unknown> {
  const lines = stdout.trim().split("\n");
  if (lines.length !== 1) {
    throw new Error(`expected one JSON document, got ${lines.length} lines`);
  }
  return z.record(z.string(), z.unknown()).parse(JSON.parse(lines[0] ?? ""));
}

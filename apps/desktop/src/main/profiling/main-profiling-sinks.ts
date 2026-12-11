import path from "node:path";
import {
  ProfilingArtifactFile,
  type ProfilingIpcRow,
  type ProfilingRenderCommitRow,
  type ProfilingSink,
  resolveProfilingDir,
} from "../../shared/profiling.js";
import { createJsonlSink, type JsonlSink } from "./jsonl-sink.js";

let resolvedProfileDir: string | null | undefined;
let ipcSink: JsonlSink | null = null;
let renderCommitSink: JsonlSink | null = null;

export function profileDir(): string | null {
  resolvedProfileDir ??= resolveProfilingDir(process.env);
  return resolvedProfileDir;
}

export function getIpcProfilingSink(): ProfilingSink<ProfilingIpcRow> | null {
  const dir = profileDir();
  if (!dir) {
    return null;
  }
  ipcSink ??= createJsonlSink(path.join(dir, ProfilingArtifactFile.Ipc));
  return ipcSink;
}

export function getRenderCommitProfilingSink(): ProfilingSink<ProfilingRenderCommitRow> | null {
  const dir = profileDir();
  if (!dir) {
    return null;
  }
  renderCommitSink ??= createJsonlSink(
    path.join(dir, ProfilingArtifactFile.RenderCommits)
  );
  return renderCommitSink;
}

export async function closeProfilingSinks(): Promise<void> {
  await ipcSink?.close();
  await renderCommitSink?.close();
  ipcSink = null;
  renderCommitSink = null;
}

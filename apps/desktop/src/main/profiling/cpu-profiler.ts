import { writeFile } from "node:fs/promises";
import { Session } from "node:inspector/promises";

type ProfilerLog = (message: string) => void;

let activeSession: Session | null = null;
let startPromise: Promise<void> | null = null;

export function startCpuProfiler(log?: ProfilerLog): void {
  if (activeSession) {
    return;
  }
  try {
    const session = new Session();
    session.connect();
    activeSession = session;
    startPromise = beginProfiling(session).catch((error: unknown) => {
      logProfilerFailure(log, "start", error);
    });
  } catch (error) {
    activeSession = null;
    startPromise = null;
    logProfilerFailure(log, "start", error);
  }
}

export async function stopCpuProfiler(
  outFile: string,
  log?: ProfilerLog
): Promise<void> {
  const session = activeSession;
  if (!session) {
    return;
  }
  activeSession = null;
  const pendingStart = startPromise;
  startPromise = null;
  try {
    await pendingStart;
    const { profile } = await session.post("Profiler.stop");
    await writeFile(outFile, JSON.stringify(profile), "utf8");
  } catch (error) {
    logProfilerFailure(log, "stop", error);
  } finally {
    try {
      session.disconnect();
    } catch {}
  }
}

async function beginProfiling(session: Session): Promise<void> {
  await session.post("Profiler.enable");
  await session.post("Profiler.start");
}

function logProfilerFailure(
  log: ProfilerLog | undefined,
  phase: "start" | "stop",
  error: unknown
): void {
  if (!log) {
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  log(`cpu-profiler ${phase} failed: ${message}`);
}

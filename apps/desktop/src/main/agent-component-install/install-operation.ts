import {
  AgentComponentInstallDiskState,
  AgentComponentInstallFailure,
  type AgentComponentInstallInspectResult,
  type AgentComponentInstallTarget,
  type AgentComponentInstallWriteResult,
} from "../../shared/agent-component-install-contract.js";
import type { DefinitionCollectorRoots } from "../packs/definition-discovery.js";
import { sha256Hex } from "../packs/definition-variant-fold.js";
import {
  readInstallDisk,
  resolveInstallFile,
  writeInstallFileAtomically,
} from "./install-file.js";
import {
  type InstallInspectRequest,
  installInspectRequestSchema,
  installWriteRequestSchema,
} from "./install-request-schema.js";
import {
  type PlannedInstallTarget,
  planInstallTargets,
  type RecordedInstall,
} from "./install-targets.js";

export type InstallOperationDeps = {
  resolveRoots: () => Promise<DefinitionCollectorRoots>;
  readRecorded: (
    kind: string,
    componentKey: string
  ) => Promise<RecordedInstall[]>;
  requestRescan: () => void;
  log?: (message: string) => void;
};

export type InstallOperation = {
  inspect(raw: unknown): Promise<AgentComponentInstallInspectResult>;
  install(raw: unknown): Promise<AgentComponentInstallWriteResult>;
};

export function createInstallOperation(
  deps: InstallOperationDeps
): InstallOperation {
  const lock = createPathLock();

  const planFor = async (
    request: InstallInspectRequest
  ): Promise<PlannedInstallTarget[]> =>
    planInstallTargets(
      request,
      await deps.resolveRoots(),
      await deps.readRecorded(request.kind, request.componentKey)
    );

  return {
    async inspect(raw) {
      const parsed = installInspectRequestSchema.safeParse(raw);
      if (!parsed.success) {
        return fail(AgentComponentInstallFailure.InvalidRequest);
      }
      const request = parsed.data;
      if (sha256Hex(request.content) !== request.hash) {
        return fail(AgentComponentInstallFailure.IncompleteRevision);
      }
      const targets: AgentComponentInstallTarget[] = [];
      for (const planned of await planFor(request)) {
        const described = await describeTarget(planned, request.hash);
        if (described) {
          targets.push(described);
        }
      }
      return { ok: true, targets };
    },

    async install(raw) {
      const parsed = installWriteRequestSchema.safeParse(raw);
      if (!parsed.success) {
        return fail(AgentComponentInstallFailure.InvalidRequest);
      }
      const request = parsed.data;
      if (sha256Hex(request.content) !== request.hash) {
        return fail(AgentComponentInstallFailure.IncompleteRevision);
      }
      const target = (await planFor(request)).find(
        (planned) => planned.path === request.targetPath
      );
      if (!target) {
        return fail(AgentComponentInstallFailure.UnknownTarget);
      }
      const result = await lock(target.path, () =>
        writeConfirmedTarget(target, request, deps)
      );
      if (result.ok) {
        deps.requestRescan();
      }
      return result;
    },
  };
}

async function describeTarget(
  planned: PlannedInstallTarget,
  revisionHash: string
): Promise<AgentComponentInstallTarget | null> {
  const resolved = await resolveInstallFile(planned);
  if (!resolved.ok) {
    return null;
  }
  const disk = await readInstallDisk(resolved.filePath, revisionHash);
  if (!disk) {
    return null;
  }
  return {
    path: planned.path,
    scope: planned.scope,
    harness: planned.harness,
    projectPath: planned.projectPath,
    recorded: planned.recorded,
    disk: disk.disk,
    diskHash: disk.diskHash,
    ...(disk.diskContent === undefined
      ? {}
      : { diskContent: disk.diskContent }),
  };
}

async function writeConfirmedTarget(
  target: PlannedInstallTarget,
  request: { content: string; hash: string; expectedDiskHash: string | null },
  deps: InstallOperationDeps
): Promise<AgentComponentInstallWriteResult> {
  const resolved = await resolveInstallFile(target);
  if (!resolved.ok) {
    return fail(resolved.reason);
  }
  const disk = await readInstallDisk(resolved.filePath, request.hash);
  if (!disk) {
    return fail(AgentComponentInstallFailure.UnsafeTarget);
  }
  if (disk.diskHash !== request.expectedDiskHash) {
    return fail(AgentComponentInstallFailure.DiskChanged);
  }
  if (disk.disk === AgentComponentInstallDiskState.Same) {
    return { ok: true, path: target.path };
  }
  try {
    const written = await writeInstallFileAtomically(
      target,
      resolved.filePath,
      request.content
    );
    return written
      ? { ok: true, path: target.path }
      : fail(AgentComponentInstallFailure.UnsafeTarget);
  } catch (error) {
    deps.log?.(
      `agent-component install write failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return fail(AgentComponentInstallFailure.WriteFailed);
  }
}

function fail(reason: AgentComponentInstallFailure): {
  ok: false;
  reason: AgentComponentInstallFailure;
} {
  return { ok: false, reason };
}

function createPathLock() {
  const tails = new Map<string, Promise<unknown>>();
  return async <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const previous = tails.get(key) ?? Promise.resolve();
    const run = previous.then(work, work);
    const tail = run.catch(() => undefined);
    tails.set(key, tail);
    try {
      return await run;
    } finally {
      if (tails.get(key) === tail) {
        tails.delete(key);
      }
    }
  };
}

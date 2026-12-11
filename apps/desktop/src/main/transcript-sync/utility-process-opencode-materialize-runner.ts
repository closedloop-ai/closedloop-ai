import { fileURLToPath } from "node:url";
import { forkElectronUtilityProcess } from "../utility-process/electron-utility-process-fork.js";
import {
  joinedMaterializeRejection,
  OpencodeMaterializeError,
  OpencodeMaterializeFailure,
} from "./opencode-materialize-outcome.js";
import {
  type OpencodeMaterializeWorkerRequest,
  OpencodeMaterializeWorkerRequestType,
  type OpencodeMaterializeWorkerResponse,
  OpencodeMaterializeWorkerResponseType,
  opencodeMaterializeWorkerResponseSchema,
  summarizeMaterializeResponseIssues,
  WORKER_INVALID_RESPONSE_MESSAGE,
} from "./opencode-materialize-worker-protocol.js";

const DEFAULT_MATERIALIZE_TIMEOUT_MS = 5 * 60_000;
const WORKER_SERVICE_NAME = "closedloop-opencode-materializer";

type WorkerFatalErrorType = "FatalError";

export type OpencodeMaterializeWorkerProcess = {
  on(event: "message", listener: (message: unknown) => void): unknown;
  on(event: "exit", listener: (code: number | null) => void): unknown;
  on(
    event: "error",
    listener: (
      type: WorkerFatalErrorType,
      location: string,
      report: string
    ) => void
  ): unknown;
  postMessage(message: OpencodeMaterializeWorkerRequest): void;
  kill(): void;
};

export type OpencodeMaterializeWorkerFork = (
  modulePath: string,
  args: string[],
  options: { serviceName: string }
) => OpencodeMaterializeWorkerProcess;

export type OpencodeMaterializeRunner = {
  materialize(): Promise<void>;
  stop(): void;
};

export function createUtilityProcessOpencodeMaterializeRunner(options: {
  stateDir: string;
  log?: (message: string) => void;
  forkWorker?: OpencodeMaterializeWorkerFork;
  materializeTimeoutMs?: number;
}): OpencodeMaterializeRunner {
  return new UtilityProcessOpencodeMaterializeRunner(
    options.stateDir,
    options.log ?? (() => undefined),
    options.forkWorker ?? forkOpencodeMaterializeWorker,
    options.materializeTimeoutMs ?? DEFAULT_MATERIALIZE_TIMEOUT_MS
  );
}

class UtilityProcessOpencodeMaterializeRunner
  implements OpencodeMaterializeRunner
{
  private readonly stateDir: string;
  private readonly log: (message: string) => void;
  private readonly forkWorker: OpencodeMaterializeWorkerFork;
  private readonly materializeTimeoutMs: number;
  private inFlight: Promise<void> | null = null;
  private cancelInFlight: ((error: OpencodeMaterializeError) => void) | null =
    null;

  constructor(
    stateDir: string,
    log: (message: string) => void,
    forkWorker: OpencodeMaterializeWorkerFork,
    materializeTimeoutMs: number
  ) {
    this.stateDir = stateDir;
    this.log = log;
    this.forkWorker = forkWorker;
    this.materializeTimeoutMs = materializeTimeoutMs;
  }

  materialize(): Promise<void> {
    const existing = this.inFlight;
    if (existing) {
      return existing.catch((error: unknown) => {
        throw joinedMaterializeRejection(error);
      });
    }
    const pass = this.runPass().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = pass;
    return pass;
  }

  stop(): void {
    this.cancelInFlight?.(
      new OpencodeMaterializeError(
        OpencodeMaterializeFailure.Canceled,
        "opencode materialize worker stopped"
      )
    );
  }

  private runPass(): Promise<void> {
    let child: OpencodeMaterializeWorkerProcess;
    try {
      child = this.forkChild();
    } catch (error) {
      return Promise.reject(materializeFailed(error));
    }
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (error: OpencodeMaterializeError | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        this.cancelInFlight = null;
        clearTimeout(timeout);
        child.kill();
        if (error) {
          reject(error);
          return;
        }
        resolve();
      };
      this.cancelInFlight = settle;
      const timeout = setTimeout(
        () =>
          settle(
            new OpencodeMaterializeError(
              OpencodeMaterializeFailure.TimedOut,
              "opencode materialize worker timed out"
            )
          ),
        this.materializeTimeoutMs
      );
      timeout.unref();
      child.on("message", (message) =>
        settle(this.errorFromWorkerMessage(message))
      );
      child.on("exit", (code) =>
        settle(
          materializeFailed(
            `opencode materialize worker exited with code ${String(code)}`
          )
        )
      );
      child.on("error", (type, location) =>
        settle(
          materializeFailed(
            `opencode materialize worker error: ${type} at ${location}`
          )
        )
      );
      try {
        child.postMessage({
          type: OpencodeMaterializeWorkerRequestType.Run,
          stateDir: this.stateDir,
        });
      } catch (error) {
        settle(materializeFailed(error));
      }
    });
  }

  private errorFromWorkerMessage(
    message: unknown
  ): OpencodeMaterializeError | null {
    const parsed = opencodeMaterializeWorkerResponseSchema.safeParse(message);
    if (!parsed.success) {
      this.log(
        `${WORKER_INVALID_RESPONSE_MESSAGE}: ${summarizeMaterializeResponseIssues(parsed.error)}`
      );
      return materializeFailed(WORKER_INVALID_RESPONSE_MESSAGE);
    }
    const response: OpencodeMaterializeWorkerResponse = parsed.data;
    for (const line of response.logs) {
      this.log(line);
    }
    if (response.type === OpencodeMaterializeWorkerResponseType.Materialized) {
      return null;
    }
    return materializeFailed(response.message);
  }

  private forkChild(): OpencodeMaterializeWorkerProcess {
    const workerPath = fileURLToPath(
      new URL("./opencode-materialize-worker.js", import.meta.url)
    );
    return this.forkWorker(workerPath, [], {
      serviceName: WORKER_SERVICE_NAME,
    });
  }
}

function forkOpencodeMaterializeWorker(
  modulePath: string,
  args: string[],
  options: { serviceName: string }
): OpencodeMaterializeWorkerProcess {
  return forkElectronUtilityProcess(modulePath, args, options);
}

function materializeFailed(reason: string | unknown): OpencodeMaterializeError {
  const message =
    typeof reason === "string"
      ? reason
      : ((reason instanceof Error ? reason.message : undefined) ??
        String(reason));
  return new OpencodeMaterializeError(
    OpencodeMaterializeFailure.Failed,
    message
  );
}

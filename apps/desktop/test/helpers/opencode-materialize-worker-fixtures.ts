import { EventEmitter } from "node:events";
import type {
  OpencodeMaterializeWorkerFork,
  OpencodeMaterializeWorkerProcess,
} from "../../src/main/transcript-sync/utility-process-opencode-materialize-runner.js";

export class FakeOpencodeMaterializeWorker extends EventEmitter {
  readonly messages: Array<{ type: string; stateDir: string }> = [];
  killed = false;
  private readonly postMessageError: unknown;

  constructor(postMessageError?: unknown) {
    super();
    this.postMessageError = postMessageError;
  }

  postMessage(message: { type: string; stateDir: string }): void {
    if (this.postMessageError !== undefined) {
      throw this.postMessageError;
    }
    this.messages.push(message);
  }
  kill(): void {
    this.killed = true;
  }
}

export function fakeOpencodeMaterializeWorkerFork(postMessageError?: unknown): {
  forkWorker: OpencodeMaterializeWorkerFork;
  children: FakeOpencodeMaterializeWorker[];
} {
  const children: FakeOpencodeMaterializeWorker[] = [];
  return {
    children,
    forkWorker: (): OpencodeMaterializeWorkerProcess => {
      const child = new FakeOpencodeMaterializeWorker(postMessageError);
      children.push(child);
      return child;
    },
  };
}

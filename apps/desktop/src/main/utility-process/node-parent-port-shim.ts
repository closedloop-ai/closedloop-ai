import type { Serializable } from "node:child_process";
import { EventEmitter } from "node:events";

export type ParentPortShimTarget = {
  on(event: "message", listener: (message: unknown) => void): unknown;
  once(event: "disconnect", listener: () => void): unknown;
  send?: (
    message: Serializable,
    sendHandle: undefined,
    options: undefined,
    callback: (error: Error | null) => void
  ) => boolean;
  exit(code?: number): void;
};

export function installNodeParentPortShim(
  target: ParentPortShimTarget = process
): boolean {
  if (Reflect.get(target, "parentPort") !== undefined) {
    return false;
  }
  if (typeof target.send !== "function") {
    return false;
  }
  const port = new NodeParentPort((message) => {
    target.send?.(message, undefined, undefined, ignoreAsyncSendFailure);
  });
  target.on("message", (data: unknown) => {
    port.emit("message", { data, ports: [] });
  });
  target.once("disconnect", () => {
    target.exit(0);
  });
  Object.defineProperty(target, "parentPort", {
    value: port,
    configurable: true,
  });
  return true;
}

class NodeParentPort extends EventEmitter {
  private readonly sendToParent: (message: Serializable) => void;

  constructor(sendToParent: (message: Serializable) => void) {
    super();
    this.sendToParent = sendToParent;
  }

  postMessage(message: Serializable): void {
    this.sendToParent(message);
  }
}

function ignoreAsyncSendFailure(): void {}

import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  type DbHostError,
  DbHostRequestKind,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";

export type DbHostChildMessageListener = (message: unknown) => void;

export type DbHostChildExitListener = (code: number | null) => void;

export type DbHostChildListenerArgs =
  | ["message", DbHostChildMessageListener]
  | ["exit", DbHostChildExitListener];

export function captureRebuiltBootError(
  serialized: DbHostError
): Promise<unknown> {
  const posted: { kind: string; id?: number }[] = [];
  let messageListener: DbHostChildMessageListener | undefined;
  const child = {
    stderr: null,
    on(...args: DbHostChildListenerArgs): unknown {
      if (args[0] === "message") {
        messageListener = args[1];
      }
      return child;
    },
    postMessage(message: { kind: string; id?: number }) {
      posted.push(message);
    },
    kill() {},
  };
  const client = new DbHostClient({
    onEmit: () => undefined,
    onLog: () => undefined,
    fork: () => child,
  });
  const started = client.start({ dataDir: "/tmp/agent-dashboard" }).then(
    () => null,
    (error: unknown) => error
  );
  messageListener?.({
    kind: DbHostResponseKind.Ready,
    id: posted.find((message) => message.kind === DbHostRequestKind.Init)?.id,
    error: serialized,
  });
  return started;
}

export function deliverChildMessages(
  messages: unknown[],
  onLog: (message: string) => void = () => undefined
): void {
  let messageListener: DbHostChildMessageListener | undefined;
  const child = {
    stderr: null,
    on(...args: DbHostChildListenerArgs): unknown {
      if (args[0] === "message") {
        messageListener = args[1];
      }
      return child;
    },
    postMessage() {},
    kill() {},
  };
  const client = new DbHostClient({
    onEmit: () => undefined,
    onLog,
    fork: () => child,
  });
  client.start({ dataDir: "/tmp/agent-dashboard" }).catch(() => {});
  if (!messageListener) {
    throw new Error("client.start did not attach a message listener");
  }
  for (const message of messages) {
    messageListener(message);
  }
}

import net from "node:net";
import {
  DAEMON_CONTROL_MAX_LINE_BYTES,
  type DaemonControlReply,
  type DaemonControlRequest,
  daemonControlReplySchema,
  resolveDaemonControlSocketPath,
} from "./daemon-control-protocol.js";

const CONTROL_TIMEOUT_MS = 30_000;

export class DaemonNotRunningError extends Error {
  constructor() {
    super("The daemon is not running");
    this.name = "DaemonNotRunningError";
  }
}

export function sendDaemonControlRequest(
  dataDir: string,
  request: DaemonControlRequest,
  options: { timeoutMs?: number } = {}
): Promise<DaemonControlReply> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(resolveDaemonControlSocketPath(dataDir));
    let buffered = "";
    socket.setTimeout(options.timeoutMs ?? CONTROL_TIMEOUT_MS, () => {
      socket.destroy(new Error("The daemon did not answer in time"));
    });
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      socket.write(`${JSON.stringify(request)}\n`);
    });
    socket.on("data", (chunk: string) => {
      buffered += chunk;
      if (buffered.length > DAEMON_CONTROL_MAX_LINE_BYTES) {
        socket.destroy(new Error("The daemon's reply was too long"));
      }
    });
    socket.on("end", () => {
      try {
        resolve(daemonControlReplySchema.parse(JSON.parse(buffered)));
      } catch (error) {
        reject(error);
      }
    });
    socket.on("error", (error: NodeJS.ErrnoException) => {
      reject(
        error.code === "ENOENT" || error.code === "ECONNREFUSED"
          ? new DaemonNotRunningError()
          : error
      );
    });
  });
}

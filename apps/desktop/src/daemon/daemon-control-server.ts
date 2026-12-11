import fs from "node:fs";
import net from "node:net";
import {
  DAEMON_CONTROL_MAX_LINE_BYTES,
  DaemonControlError,
  type DaemonControlReply,
  type DaemonControlRequest,
  daemonControlRequestSchema,
  resolveDaemonControlSocketPath,
} from "./daemon-control-protocol.js";

const CONTROL_SOCKET_MODE = 0o600;
const CONTROL_SOCKET_UMASK = 0o177;
const CONTROL_IDLE_TIMEOUT_MS = 10_000;
const NEWLINE = "\n";

export type DaemonControlHandler = (
  request: DaemonControlRequest
) => Promise<DaemonControlReply>;

export type DaemonControlServer = {
  socketPath: string;
  stop(): Promise<void>;
};

export async function startDaemonControlServer(input: {
  dataDir: string;
  handle: DaemonControlHandler;
}): Promise<DaemonControlServer> {
  const socketPath = resolveDaemonControlSocketPath(input.dataDir);
  fs.rmSync(socketPath, { force: true });
  const connections = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    connections.add(socket);
    socket.on("close", () => connections.delete(socket));
    serveConnection(socket, input.handle);
  });
  await listenOwnerOnly(server, socketPath);
  return {
    socketPath,
    stop: () =>
      new Promise((resolve) => {
        server.close(() => {
          fs.rmSync(socketPath, { force: true });
          resolve();
        });
        for (const socket of connections) {
          socket.destroy();
        }
      }),
  };
}

function listenOwnerOnly(
  server: net.Server,
  socketPath: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    const umask = process.umask(CONTROL_SOCKET_UMASK);
    try {
      server.listen(socketPath, () => {
        server.off("error", reject);
        fs.chmodSync(socketPath, CONTROL_SOCKET_MODE);
        resolve();
      });
    } finally {
      process.umask(umask);
    }
  });
}

function serveConnection(
  socket: net.Socket,
  handle: DaemonControlHandler
): void {
  let buffered = "";
  let answered = false;
  socket.setEncoding("utf8");
  socket.setTimeout(CONTROL_IDLE_TIMEOUT_MS, () => socket.destroy());
  socket.on("error", () => socket.destroy());
  socket.on("data", (chunk: string) => {
    if (answered) {
      return;
    }
    buffered += chunk;
    const end = buffered.indexOf(NEWLINE);
    if (end === -1) {
      if (buffered.length > DAEMON_CONTROL_MAX_LINE_BYTES) {
        socket.destroy();
      }
      return;
    }
    answered = true;
    socket.setTimeout(0);
    answerLine(buffered.slice(0, end), handle)
      .then((reply) => socket.end(`${JSON.stringify(reply)}${NEWLINE}`))
      .catch(() => socket.destroy());
  });
}

async function answerLine(
  line: string,
  handle: DaemonControlHandler
): Promise<DaemonControlReply> {
  const request = parseRequest(line);
  if (request === null) {
    return { ok: false, error: DaemonControlError.InvalidRequest };
  }
  try {
    return await handle(request);
  } catch {
    return { ok: false, error: DaemonControlError.CommandFailed };
  }
}

function parseRequest(line: string): DaemonControlRequest | null {
  try {
    const parsed = daemonControlRequestSchema.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

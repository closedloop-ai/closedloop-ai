import { once } from "node:events";
import { createServer, type Socket } from "node:net";

/**
 * A Postgres stand-in for ISS-14878: it completes pg's startup handshake and
 * answers simple-protocol statements until `blackhole()` is called, then reads
 * everything and answers nothing — a server that vanished without closing the
 * socket, which is what a client sees mid-failover.
 *
 * Speaks only what pg 8.20.0 needs for a trust login and a simple query
 * (protocol 3.0: AuthenticationOk, ReadyForQuery, CommandComplete).
 */
export type BlackholePostgres = {
  port: number;
  /** Stop answering every connection, open or future. */
  blackhole: () => void;
  /** Resolves when the server sees the next client socket close. */
  nextClose: () => Promise<void>;
  /** Client sockets currently open on the server side. */
  openSockets: () => number;
  close: () => Promise<void>;
};

export async function startBlackholePostgres(): Promise<BlackholePostgres> {
  let answering = true;
  const sockets = new Set<Socket>();
  const closeWaiters: (() => void)[] = [];

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => {
      sockets.delete(socket);
      for (const resolve of closeWaiters.splice(0)) {
        resolve();
      }
    });
    socket.on("error", () => {
      // A destroyed client socket resets the connection; that is the point.
    });
    let buffered: Buffer = Buffer.alloc(0);
    let started = false;
    socket.on("data", (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      for (;;) {
        const parsed = started ? readMessage(buffered) : readStartup(buffered);
        if (!parsed) {
          return;
        }
        buffered = parsed.rest;
        if (!(started || answering)) {
          return;
        }
        if (!started) {
          started = true;
          socket.write(
            Buffer.concat([authenticationOk(), readyForQuery(IDLE)])
          );
          continue;
        }
        if (answering && parsed.type === SIMPLE_QUERY) {
          socket.write(Buffer.concat([commandComplete(), readyForQuery(IDLE)]));
        }
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("expected a TCP address");
  }
  const { port } = address;

  return {
    port,
    blackhole: () => {
      answering = false;
    },
    nextClose: () =>
      new Promise<void>((resolve) => {
        closeWaiters.push(resolve);
      }),
    openSockets: () => sockets.size,
    close: async () => {
      for (const socket of sockets) {
        socket.destroy();
      }
      server.close();
      await once(server, "close");
    },
  };
}

const SIMPLE_QUERY = "Q";
const IDLE = "I";

type Parsed = { type: string; rest: Buffer };

/** The startup packet has no type byte: int32 length, then the body. */
function readStartup(buffer: Buffer): Parsed | null {
  if (buffer.length < 4) {
    return null;
  }
  const length = buffer.readInt32BE(0);
  if (buffer.length < length) {
    return null;
  }
  return { type: "startup", rest: buffer.subarray(length) };
}

/** Every later message: type byte, int32 length (self-inclusive), body. */
function readMessage(buffer: Buffer): Parsed | null {
  if (buffer.length < 5) {
    return null;
  }
  const length = buffer.readInt32BE(1);
  if (buffer.length < 1 + length) {
    return null;
  }
  return {
    type: String.fromCharCode(buffer[0]),
    rest: buffer.subarray(1 + length),
  };
}

function authenticationOk(): Buffer {
  const message = Buffer.alloc(9);
  message.write("R", 0);
  message.writeInt32BE(8, 1);
  message.writeInt32BE(0, 5);
  return message;
}

function readyForQuery(status: string): Buffer {
  const message = Buffer.alloc(6);
  message.write("Z", 0);
  message.writeInt32BE(5, 1);
  message.write(status, 5);
  return message;
}

function commandComplete(): Buffer {
  const tag = Buffer.from("SELECT 0\0");
  const header = Buffer.alloc(5);
  header.write("C", 0);
  header.writeInt32BE(4 + tag.length, 1);
  return Buffer.concat([header, tag]);
}

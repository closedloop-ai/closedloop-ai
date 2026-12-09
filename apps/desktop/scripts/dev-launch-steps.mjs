// @ts-check
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

export const REUSE_BUILD_ARG = "--reuse-build";

/**
 * @param {readonly string[]} argv
 * @returns {{ beforeServer: string[], afterServer: string[] }} `pnpm run`
 *   script names, in order. `beforeServer` runs before the Vite dev server is
 *   created, `afterServer` after it.
 */
export function devLaunchBuildSteps(argv) {
  if (argv.includes(REUSE_BUILD_ARG)) {
    return { afterServer: [], beforeServer: [] };
  }
  const afterServer = ["prebuild", "db:generate", "build:main:dev"];
  if (argv.includes("--static-renderer")) {
    afterServer.push("build:renderer");
  }
  return { afterServer, beforeServer: ["build:deps"] };
}

export const RENDERER_PORT_ENV = "DESKTOP_RENDERER_PORT";

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ port: number, strictPort: boolean }} the pinned port, which the
 *   server must bind or fail, or any free port when none is pinned. Throws on
 *   a value that is not a TCP port.
 */
export function rendererServerPort(env) {
  const raw = env[RENDERER_PORT_ENV];
  if (raw === undefined || raw === "") {
    return { port: 0, strictPort: false };
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > MAX_TCP_PORT) {
    throw new Error(
      `${RENDERER_PORT_ENV} must be a TCP port from 1 to ${MAX_TCP_PORT}, got ${JSON.stringify(raw)}`
    );
  }
  return { port, strictPort: true };
}

export const RENDERER_PORT_HANDOFF = "vibe-renderer-port-handoff";

/**
 * Listens on the renderer port, first asking a pinned port's holder for it.
 *
 * @param {{ listen: () => Promise<unknown> }} server
 * @param {{ port: number, strictPort: boolean }} pin from {@link rendererServerPort}
 */
export async function listenRendererServer(server, pin) {
  if (pin.strictPort) {
    await claimRendererPort(pin.port);
  }
  await server.listen();
}

/**
 * Asks whatever listens on 127.0.0.1:`port` to let it go, until nothing answers
 * there or `timeoutMs` passes. Resolves either way: the strict bind after it
 * reports a port that is still taken.
 *
 * @param {number} port
 * @param {{ timeoutMs?: number, retryMs?: number }} [options]
 */
export async function claimRendererPort(
  port,
  { timeoutMs = CLAIM_TIMEOUT_MS, retryMs = CLAIM_RETRY_MS } = {}
) {
  const deadline = Date.now() + timeoutMs;
  while ((await requestHandoff(port)) && Date.now() < deadline) {
    await sleep(retryMs);
  }
}

/**
 * @param {number} port
 * @returns {Promise<boolean>} whether something listens there, and so was sent
 *   the request.
 */
function requestHandoff(port) {
  return new Promise((resolve) => {
    const socket = connect({ host: "127.0.0.1", port });
    socket.on("connect", () => {
      socket.end(`${RENDERER_PORT_HANDOFF} ${process.pid}\n`);
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

const MAX_TCP_PORT = 65_535;
const CLAIM_TIMEOUT_MS = 30_000;
const CLAIM_RETRY_MS = 100;

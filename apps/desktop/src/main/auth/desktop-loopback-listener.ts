import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import {
  DESKTOP_ACCOUNT_CREATED_QUERY_PARAM,
  DESKTOP_BOOTSTRAP_QUERY_PARAM,
  isDesktopAccountCreatedValue,
  isDesktopBootstrapValue,
} from "@repo/api/src/types/desktop-authorize-url";
import { DESKTOP_HANDOFF_HTML } from "./desktop-handoff-page.js";

const LOOPBACK_HOST = "127.0.0.1";
const CALLBACK_PATH = "/cb";
export type LoopbackCallback = {
  code: string | null;
  state: string | null;
  error: string | null;
  accountCreated: boolean;
  desktopBootstrap?: boolean;
};

export type DesktopLoopbackListener = {
  redirectUri: string;
  waitForCallback: (signal: AbortSignal) => Promise<LoopbackCallback | null>;
  close: () => Promise<void>;
};

type StartLoopbackListenerOptions = {
  createServerImpl?: typeof createServer;
};

export function startDesktopLoopbackListener(
  options: StartLoopbackListenerOptions = {}
): Promise<DesktopLoopbackListener> {
  const createServerFn = options.createServerImpl ?? createServer;

  return new Promise((resolve, reject) => {
    let received: LoopbackCallback | null = null;
    let deliver: ((callback: LoopbackCallback) => void) | null = null;

    const server = createServerFn((req, res) => {
      const callback = handleRequest(req, res);
      if (!callback || received) {
        return;
      }
      received = callback;
      deliver?.(callback);
    });

    server.once("error", reject);

    server.listen({ host: LOOPBACK_HOST, port: 0 }, () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("loopback listener bound no port"));
        return;
      }
      const redirectUri = `http://${LOOPBACK_HOST}:${address.port}${CALLBACK_PATH}`;

      const waitForCallback = (
        signal: AbortSignal
      ): Promise<LoopbackCallback | null> => {
        if (received) {
          return Promise.resolve(received);
        }
        if (signal.aborted) {
          return Promise.resolve(null);
        }
        return new Promise((resolveWait) => {
          const onAbort = () => {
            deliver = null;
            resolveWait(null);
          };
          signal.addEventListener("abort", onAbort, { once: true });
          deliver = (callback) => {
            signal.removeEventListener("abort", onAbort);
            resolveWait(callback);
          };
        });
      };

      const close = (): Promise<void> =>
        new Promise((resolveClose) => {
          server.closeAllConnections?.();
          server.close(() => resolveClose());
        });

      resolve({ redirectUri, waitForCallback, close });
    });
  });
}

function handleRequest(
  req: IncomingMessage,
  res: ServerResponse
): LoopbackCallback | null {
  let url: URL;
  try {
    url = new URL(req.url ?? "/", `http://${LOOPBACK_HOST}`);
  } catch {
    res.writeHead(400, { Connection: "close" }).end();
    return null;
  }
  if (url.pathname !== CALLBACK_PATH) {
    res.writeHead(404, { Connection: "close" }).end();
    return null;
  }
  res
    .writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; frame-ancestors 'none'",
      Connection: "close",
    })
    .end(DESKTOP_HANDOFF_HTML);
  return {
    code: url.searchParams.get("code"),
    state: url.searchParams.get("state"),
    error: url.searchParams.get("error"),
    accountCreated: isDesktopAccountCreatedValue(
      url.searchParams.get(DESKTOP_ACCOUNT_CREATED_QUERY_PARAM)
    ),
    desktopBootstrap: isDesktopBootstrapValue(
      url.searchParams.get(DESKTOP_BOOTSTRAP_QUERY_PARAM)
    ),
  };
}

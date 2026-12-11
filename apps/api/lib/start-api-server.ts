import { createServer, type Server } from "node:http";
import next from "next";
import { trackRequest } from "./graceful-shutdown";

export type ApiServerHandle = {
  readonly server: Server;
  readonly port: number;
  readonly app: ReturnType<typeof next>;
};

export function startApiServer(): Promise<ApiServerHandle> {
  const dev = isNextDevMode(process.env);
  const hostname = process.env.HOST ?? "0.0.0.0";
  const port = Number.parseInt(process.env.PORT ?? "3002", 10);

  const app = next({ dev, hostname, port });
  const handle = app.getRequestHandler();

  return app.prepare().then(
    () =>
      new Promise<ApiServerHandle>((resolve, reject) => {
        // Passed as options, not set afterwards, so Node validates the pairing:
        // createServer throws ERR_OUT_OF_RANGE for a headersTimeout above
        // requestTimeout (Node 24.22.1). Both deadlines run from the start of
        // the message, so with requestTimeout at its 300 s default a request
        // whose headers never finish gets its 408 at 300 s and headersTimeout
        // never fires (#10337 review, measured on Node 24.22.1).
        const server = createServer(
          {
            keepAliveTimeout: API_KEEP_ALIVE_TIMEOUT_MS,
            // ISS-14751 AC1: headersTimeout above keepAliveTimeout.
            headersTimeout: API_HEADERS_TIMEOUT_MS,
            requestTimeout: API_HEADERS_TIMEOUT_MS,
          },
          (request, response) => {
            trackRequest(request, response, () =>
              handle(request, response).catch((error) => {
                console.error("Failed handling API request", error);
                if (response.headersSent) {
                  response.end();
                } else {
                  response.statusCode = 500;
                  response.end("Internal Server Error");
                }
              })
            );
          }
        );

        const onListenError = (error: Error) => {
          reject(error);
        };
        server.once("error", onListenError);

        server.listen(port, hostname, () => {
          server.removeListener("error", onListenError);
          const address = server.address();
          const boundPort =
            typeof address === "object" && address !== null
              ? address.port
              : port;
          console.log(`> Ready on http://${hostname}:${boundPort}`);
          resolve({ server, port: boundPort, app });
        });
      })
  );
}

export function isNextDevMode(env: NodeJS.ProcessEnv): boolean {
  return env.NODE_ENV === "development";
}

/**
 * ISS-14751. example-infrastructure `_envcommon/api-ecs.hcl` `alb_idle_timeout`
 * (350 s) plus one second, so the ALB, not this server, closes an idle
 * connection. Below it, the server can close a connection the ALB has just sent
 * a request on, and the ALB answers that request with a 502.
 */
const API_KEEP_ALIVE_TIMEOUT_MS = 351_000;

/**
 * One second above `API_KEEP_ALIVE_TIMEOUT_MS` (ISS-14751 AC1). It is also the
 * requestTimeout: anything lower pre-empts it, and equal is the smallest value
 * Node accepts beside it.
 */
const API_HEADERS_TIMEOUT_MS = API_KEEP_ALIVE_TIMEOUT_MS + 1000;

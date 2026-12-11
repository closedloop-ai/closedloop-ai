import type { Server as HttpServer } from "node:http";
import type { Server as HttpsServer } from "node:https";

export function startDesktopBrowserBridgeServer(options: {
  allowedOrigin: string;
  clientToken: string;
  hostToken: string;
  httpServer: HttpServer | HttpsServer;
  now?: () => number;
}): {
  close: () => Promise<void>;
};

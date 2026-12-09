import fs from "node:fs/promises";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { gatewayLog } from "../main/logging/gateway-logger.js";
import {
  type ComputeTargetCapabilities,
  DEFAULT_GATEWAY_PORT,
  FALLBACK_GATEWAY_PORTS,
  type HealthResponse,
} from "../shared/contracts.js";
import { GatewayRouter } from "./router.js";

export type DesktopGatewayServerOptions = {
  host: string;
  preferredPort: number;
  fallbackPorts: readonly number[];
  webAppOrigin: string;
  getWebAppOrigin?: () => string;
  machineName: string;
  version: string;
  capabilities: ComputeTargetCapabilities;
  getOnboardingCompleted?: () => boolean;
  discoveryFilePath?: string;
  prodOriginsOnly?: boolean;
  onUnexpectedClose?: () => void;
  getGatewayId?: () => string;
};

export class DesktopGatewayServer {
  private readonly options: DesktopGatewayServerOptions;
  private readonly router: GatewayRouter;
  private server: Server | null = null;
  private alive = false;
  private activePort: number;

  constructor(options: DesktopGatewayServerOptions) {
    this.options = {
      ...options,
      getGatewayId: options.getGatewayId ?? (() => ""),
      discoveryFilePath:
        options.discoveryFilePath ??
        path.join(os.homedir(), ".closedloop-ai", "electron-port"),
    };
    this.activePort = this.options.preferredPort;
    this.router = new GatewayRouter({
      webAppOrigin: this.options.webAppOrigin,
      getWebAppOrigin: this.options.getWebAppOrigin,
      machineName: this.options.machineName,
      version: this.options.version,
      capabilities: this.options.capabilities,
      getOnboardingCompleted: this.options.getOnboardingCompleted,
      getActivePort: () => this.activePort,
      prodOriginsOnly: this.options.prodOriginsOnly,
      getGatewayId: this.options.getGatewayId ?? (() => ""),
    });
  }

  static createDefault(
    webAppOrigin: string,
    machineName: string,
    version: string,
    capabilities: ComputeTargetCapabilities,
    getWebAppOrigin?: () => string,
    prodOriginsOnly?: boolean,
    onUnexpectedClose?: () => void,
    getGatewayId: () => string = () => "",
    getOnboardingCompleted?: () => boolean
  ): DesktopGatewayServer {
    return new DesktopGatewayServer({
      host: "127.0.0.1",
      preferredPort: DEFAULT_GATEWAY_PORT,
      fallbackPorts: FALLBACK_GATEWAY_PORTS,
      webAppOrigin,
      getWebAppOrigin,
      machineName,
      version,
      capabilities,
      prodOriginsOnly,
      onUnexpectedClose,
      getGatewayId,
      getOnboardingCompleted,
    });
  }
  getAddress(): DesktopGatewayServerOptions {
    return this.options;
  }

  getActivePort(): number {
    return this.activePort;
  }

  getHealthResponse(): HealthResponse {
    return {
      status: "ok",
      machineName: this.options.machineName,
      capabilities: this.options.capabilities,
      gatewayId: this.options.getGatewayId?.() || undefined,
      onboardingCompleted: this.options.getOnboardingCompleted?.() ?? false,
      version: this.options.version,
      port: this.activePort,
    };
  }

  async start(): Promise<void> {
    if (this.server) {
      return;
    }

    const candidates = [
      this.options.preferredPort,
      ...this.options.fallbackPorts,
    ];
    let lastError: Error | null = null;

    for (const candidate of candidates) {
      const candidateServer = createServer((request, response) => {
        void this.router.handle(request, response);
      });

      try {
        await this.listen(candidateServer, candidate);
        this.server = candidateServer;
        this.alive = true;
        const addr = candidateServer.address();
        this.activePort =
          typeof addr === "object" && addr ? addr.port : candidate;
        candidateServer.on("error", (err) => {
          gatewayLog.error("gateway-server", `Server error: ${err.message}`);
        });
        candidateServer.on("close", () => {
          if (this.server === candidateServer) {
            this.alive = false;
            this.server = null;
            gatewayLog.warn("gateway-server", "Server closed unexpectedly");
            this.options.onUnexpectedClose?.();
          }
        });
        await this.writeDiscoveryFile();
        return;
      } catch (error) {
        candidateServer.removeAllListeners();
        candidateServer.close();
        const boundError = error as NodeJS.ErrnoException;
        if (boundError.code === "EADDRINUSE") {
          lastError = boundError;
          continue;
        }
        throw error;
      }
    }

    throw new Error(
      `failed to bind gateway server to any candidate port (${candidates.join(", ")}): ${lastError?.message ?? "unknown error"}`
    );
  }

  async stop(): Promise<void> {
    this.alive = false;
    if (!this.server) {
      return;
    }

    const runningServer = this.server;
    this.server = null;
    await new Promise<void>((resolve, reject) => {
      runningServer.close((error) => {
        if (
          error &&
          (error as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING"
        ) {
          reject(error);
          return;
        }
        resolve();
      });
      runningServer.closeAllConnections();
    });
  }

  isAlive(): boolean {
    return this.alive && this.server?.listening === true;
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  private async listen(server: Server, port: number): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, this.options.host, () => resolve());
    });
  }

  private async writeDiscoveryFile(): Promise<void> {
    if (!this.options.discoveryFilePath) {
      return;
    }

    const discoveryDirectory = path.dirname(this.options.discoveryFilePath);
    await fs.mkdir(discoveryDirectory, { recursive: true });
    await fs.writeFile(
      this.options.discoveryFilePath,
      String(this.activePort),
      "utf-8"
    );
  }
}

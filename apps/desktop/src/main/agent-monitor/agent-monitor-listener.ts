import type { IncomingMessage, ServerResponse } from "node:http";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { z } from "zod";
import { AGENT_MONITOR_PORT } from "../../shared/contracts.js";
import type {
  HookData,
  HookHarness,
} from "../dashboard/agent-dashboard-db-types.js";
import {
  SessionMeshCommandRejection,
  type SessionMeshHookSink,
} from "../session-mesh/session-mesh-hook-contract.js";

const HOST = "127.0.0.1";
export const AGENT_MONITOR_PORT_ENV = "CLAUDE_DASHBOARD_PORT";
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const CLAUDE_HOOK_EVENT_PATH = "/api/hooks/event";
export const SESSION_MESH_HOOK_EVENT_PATH = "/api/session-mesh/hook";
const CODEX_SESSION_MESH_HOOK_EVENT_PATH = "/api/session-mesh/codex-hook";
const GROK_SESSION_MESH_HOOK_EVENT_PATH = "/api/session-mesh/grok-hook";
const SESSION_MESH_HOOK_HARNESS_BY_PATH: ReadonlyMap<
  string | undefined,
  SessionMeshHarness
> = new Map([
  [SESSION_MESH_HOOK_EVENT_PATH, SessionMeshHarness.Claude],
  [CODEX_SESSION_MESH_HOOK_EVENT_PATH, SessionMeshHarness.Codex],
  [GROK_SESSION_MESH_HOOK_EVENT_PATH, SessionMeshHarness.Grok],
]);
const PROVIDER_HINT_FIELD = "__provider";

export type AgentHookLifecycle = {
  processEvent(
    hookType: string,
    data: HookData,
    harness: HookHarness
  ): boolean | Promise<boolean>;
};

export type { SessionMeshHookEvent } from "../session-mesh/session-mesh-hook-contract.js";

const HookEnvelopeSchema = z.object({
  hook_type: z.string(),
  data: z.record(z.string(), z.unknown()).optional(),
});

const SessionMeshHookEnvelopeSchema = HookEnvelopeSchema.extend({
  harness: z.enum(SessionMeshHarness),
});

export type AgentHookListenerOptions = {
  lifecycle: AgentHookLifecycle;
  onSessionMeshHookEvent?: SessionMeshHookSink;
  log?: (message: string) => void;
  onBindError?: (reason: string) => void;
  port?: number;
};

export class AgentHookListener {
  private readonly options: AgentHookListenerOptions;
  private readonly port: number;
  private boundPort: number | null = null;
  private server: http.Server | null = null;
  private ready = false;

  constructor(options: AgentHookListenerOptions) {
    this.options = options;
    this.port = options.port ?? AGENT_MONITOR_PORT;
  }

  isReady(): boolean {
    return this.ready;
  }

  getUrl(): string | null {
    return this.ready && this.boundPort != null
      ? `http://${HOST}:${this.boundPort}`
      : null;
  }

  start(): Promise<void> {
    if (this.server) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const server = http.createServer((req, res) => {
        this.handleRequest(req, res);
      });
      server.on("error", (error: NodeJS.ErrnoException) => {
        this.ready = false;
        const reason =
          error.code === "EADDRINUSE"
            ? `Agent capture port ${this.port} is already in use; agent monitoring is off this session.`
            : `Agent hook listener error: ${error.message}`;
        this.log(reason);
        this.options.onBindError?.(reason);
        resolve();
      });
      server.listen(this.port, HOST, () => {
        const address = server.address() as AddressInfo | null;
        this.boundPort = address?.port ?? this.port;
        this.ready = true;
        this.log(
          `agent hook listener ready on http://${HOST}:${this.boundPort}`
        );
        resolve();
      });
      this.server = server;
    });
  }

  publishEphemeralPort(env: NodeJS.ProcessEnv = process.env): void {
    if (
      !this.ready ||
      this.boundPort === null ||
      this.boundPort === AGENT_MONITOR_PORT
    ) {
      return;
    }
    env[AGENT_MONITOR_PORT_ENV] = String(this.boundPort);
    this.log(`${AGENT_MONITOR_PORT_ENV}=${this.boundPort} for spawned agents`);
  }

  stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.ready = false;
    if (!server) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }

  private log(message: string): void {
    this.options.log?.(message);
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    if (req.method === "GET" && req.url === "/api/health") {
      this.json(res, 200, { ok: true });
      return;
    }
    const isHookPost =
      req.method === "POST" &&
      (req.url === CLAUDE_HOOK_EVENT_PATH ||
        SESSION_MESH_HOOK_HARNESS_BY_PATH.has(req.url));
    if (isHookPost && (req.headers.origin || req.headers["sec-fetch-site"])) {
      this.json(res, 403, { ok: false });
      return;
    }
    if (isHookPost && req.url === CLAUDE_HOOK_EVENT_PATH) {
      this.handleHookEvent(req, res);
      return;
    }
    if (isHookPost) {
      this.handleSessionMeshHookEvent(req, res);
      return;
    }
    this.json(res, 404, { ok: false, error: "not found" });
  }

  private handleHookEvent(req: IncomingMessage, res: ServerResponse): void {
    readBody(req, MAX_BODY_BYTES)
      .then((body) => {
        try {
          const parsed = HookEnvelopeSchema.safeParse(JSON.parse(body));
          if (!parsed.success) {
            this.json(res, 200, { ok: true, skipped: "invalid" });
            return;
          }
          const { hook_type: hookType, data: rawData } = parsed.data;
          const data = (rawData ?? {}) as HookData;

          if (Object.hasOwn(data, PROVIDER_HINT_FIELD)) {
            this.json(res, 200, { ok: true, skipped: "invalid-provider-hint" });
            return;
          }

          Promise.resolve(
            this.options.lifecycle.processEvent(hookType, data, "claude")
          )
            .then(() => this.json(res, 200, { ok: true }))
            .catch((error: unknown) => {
              this.log(
                `agent hook listener: failed to process event: ${error instanceof Error ? error.message : String(error)}`
              );
              this.json(res, 200, { ok: false });
            });
        } catch (error) {
          this.log(
            `agent hook listener: failed to handle event: ${error instanceof Error ? error.message : String(error)}`
          );
          this.json(res, 200, { ok: false });
        }
      })
      .catch(() => {
        this.json(res, 200, { ok: false });
      });
  }

  private handleSessionMeshHookEvent(
    req: IncomingMessage,
    res: ServerResponse
  ): void {
    let asked: { hookType: string; session: string } | undefined;
    res.on("close", () => {
      if (asked && !res.writableFinished) {
        this.log(
          `session mesh hook listener: the handler abandoned ${asked.hookType} for session ${asked.session} before Desktop answered`
        );
      }
    });
    readBody(req, MAX_BODY_BYTES)
      .then((body) => {
        const parsed = SessionMeshHookEnvelopeSchema.safeParse(
          JSON.parse(body)
        );
        const harness =
          SESSION_MESH_HOOK_HARNESS_BY_PATH.get(req.url) ??
          SessionMeshHarness.Claude;
        if (parsed.success) {
          asked = {
            hookType: parsed.data.hook_type.slice(0, 100),
            session: hookSessionOf(parsed.data.data),
          };
        }
        if (
          !parsed.success ||
          parsed.data.harness !== harness ||
          !this.options.onSessionMeshHookEvent
        ) {
          this.json(res, 200, { ok: true, skipped: "unavailable" });
          return;
        }
        const data = (parsed.data.data ?? {}) as HookData;
        if (Object.hasOwn(data, PROVIDER_HINT_FIELD)) {
          this.json(res, 200, { ok: true, skipped: "invalid-provider-hint" });
          return;
        }
        Promise.resolve(
          this.options.onSessionMeshHookEvent({
            harness,
            hookType: parsed.data.hook_type,
            data,
            localToken:
              typeof req.headers["x-session-mesh-token"] === "string"
                ? req.headers["x-session-mesh-token"]
                : undefined,
          })
        )
          .then((result) => this.json(res, 200, { ok: true, ...result }))
          .catch((error: unknown) => {
            this.log(
              `session mesh hook listener: failed to process event: ${error instanceof Error ? error.message : String(error)}`
            );
            this.json(
              res,
              200,
              error instanceof SessionMeshCommandRejection
                ? { ok: false, error: error.message }
                : { ok: false }
            );
          });
      })
      .catch(() => this.json(res, 200, { ok: false }));
  }

  private json(res: ServerResponse, status: number, payload: unknown): void {
    const body = JSON.stringify(payload);
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(body);
  }
}

function readBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) {
        chunks.push(chunk);
      }
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(new Error("payload too large"));
        return;
      }
      resolve(Buffer.concat(chunks).toString("utf-8"));
    });
    req.on("error", reject);
  });
}

function hookSessionOf(data: Record<string, unknown> | undefined): string {
  const id = data?.session_id ?? data?.sessionId;
  return typeof id === "string" && id ? id.slice(0, 200) : "unknown";
}

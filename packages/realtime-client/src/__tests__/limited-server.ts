import { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import {
  type ErrorPayload,
  type JoinAck,
  joinPayloadSchema,
  leavePayloadSchema,
  RealtimeEvent,
  SIGNAL_FLOOD_MAX_REFUSALS,
  SIGNAL_FLOOD_WINDOW_MS,
  SIGNAL_MAX_CHANNELS_PER_CONNECTION,
  SIGNAL_MESSAGE_BURST,
  SIGNAL_MESSAGE_REFILL_PER_SECOND,
} from "@repo/realtime-contract/protocol";
import type { CreateRealtimeSocket, RealtimeSocketOptions } from "../socket";
import { TOKEN_TTL_MS } from "./client-harness";
import { FakeSocket } from "./fake-socket";

export const NETWORK_LATENCY_MS = 20;

export const SERVER_DISCONNECT_REASON = "io server disconnect";

export type LimitedServerStats = {
  floodDisconnects: number;
  refusals: number;
  capRefusals: number;
  maxJoinsInFlight: number;
  connectCalls: number[];
  serverDisconnects: number[];
  refreshAcks: number;
  refreshRefusals: number;
  tokenExpiries: number;
};

export class LimitedServer {
  readonly stats: LimitedServerStats = {
    floodDisconnects: 0,
    refusals: 0,
    capRefusals: 0,
    maxJoinsInFlight: 0,
    connectCalls: [],
    serverDisconnects: [],
    refreshAcks: 0,
    refreshRefusals: 0,
    tokenExpiries: 0,
  };
  readonly sockets: LimitedServerSocket[] = [];
  kickAfterMs: number | undefined;

  readonly create: CreateRealtimeSocket = (url, options) => {
    const socket = new LimitedServerSocket(url, options, this);
    this.sockets.push(socket);
    return socket;
  };

  kick(): void {
    for (const socket of this.sockets) {
      socket.closeFromServer();
    }
  }

  stallFor(ms: number): void {
    for (const socket of this.sockets) {
      socket.stall(ms);
    }
  }

  rooms(): string[] {
    return this.sockets.at(-1)?.heldRooms() ?? [];
  }
}

class LimitedServerSocket extends FakeSocket {
  private readonly server: LimitedServer;
  private session = 0;
  private serverOpen = false;
  private tokens = 0;
  private refilledAt = 0;
  private refusalWindowStartedAt = Number.NEGATIVE_INFINITY;
  private refusedInWindow = 0;
  private joinsInFlight = 0;
  private stalledUntil = Number.NEGATIVE_INFINITY;
  private readonly stalled: { event: string; args: unknown[] }[] = [];
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly rooms = new Set<string>();

  constructor(
    url: string,
    options: RealtimeSocketOptions,
    server: LimitedServer
  ) {
    super(url, options);
    this.server = server;
  }

  override connect(): void {
    super.connect();
    this.server.stats.connectCalls.push(Date.now());
    const session = this.session;
    setTimeout(() => {
      if (session === this.session) {
        this.runAuth(() => this.admit());
      }
    }, NETWORK_LATENCY_MS);
  }

  override disconnect(): void {
    this.serverOpen = false;
    this.session += 1;
    super.disconnect();
  }

  override emit(event: string, ...args: unknown[]): void {
    super.emit(event, ...args);
    if (!this.serverOpen) {
      return;
    }
    if (Date.now() < this.stalledUntil) {
      this.stalled.push({ event, args });
      return;
    }
    this.receive(event, args);
  }

  stall(ms: number): void {
    this.stalledUntil = Date.now() + ms;
    const session = this.session;
    setTimeout(() => {
      if (session !== this.session) {
        return;
      }
      for (const { event, args } of this.stalled.splice(0)) {
        if (this.serverOpen) {
          this.receive(event, args);
        }
      }
    }, ms);
  }

  heldRooms(): string[] {
    return [...this.rooms];
  }

  private receive(event: string, args: unknown[]): void {
    if (event === RealtimeEvent.Join) {
      this.joinsInFlight += 1;
      this.server.stats.maxJoinsInFlight = Math.max(
        this.server.stats.maxJoinsInFlight,
        this.joinsInFlight
      );
    }
    if (this.takeToken()) {
      this.handle(event, args);
      return;
    }
    this.server.stats.refusals += 1;
    if (event === RealtimeEvent.Refresh) {
      this.server.stats.refreshRefusals += 1;
    }
    if (this.countRefusal()) {
      this.server.stats.floodDisconnects += 1;
      this.closeFromServer(RATE_LIMITED_ERROR);
      return;
    }
    if (typeof args.at(-1) === "function") {
      this.reply(event, args, RATE_LIMITED_ACK);
    } else {
      this.deliver(() => this.fire(RealtimeEvent.Error, RATE_LIMITED_ERROR));
    }
  }

  closeFromServer(error?: ErrorPayload): void {
    if (!this.serverOpen) {
      return;
    }
    this.serverOpen = false;
    this.deliver(() => {
      this.server.stats.serverDisconnects.push(Date.now());
      this.session += 1;
      if (error !== undefined) {
        this.fire(RealtimeEvent.Error, error);
      }
      if (this.connected) {
        this.drop(SERVER_DISCONNECT_REASON);
      }
    });
  }

  private admit(): void {
    this.session += 1;
    this.serverOpen = true;
    this.tokens = SIGNAL_MESSAGE_BURST;
    this.refilledAt = Date.now();
    this.refusalWindowStartedAt = Number.NEGATIVE_INFINITY;
    this.refusedInWindow = 0;
    this.joinsInFlight = 0;
    this.stalledUntil = Number.NEGATIVE_INFINITY;
    this.stalled.length = 0;
    this.rooms.clear();
    this.armExpiry();
    const { kickAfterMs } = this.server;
    if (kickAfterMs !== undefined) {
      const session = this.session;
      setTimeout(() => {
        if (session === this.session) {
          this.closeFromServer();
        }
      }, kickAfterMs);
    }
    this.accept();
  }

  private armExpiry(): void {
    if (this.expiryTimer !== undefined) {
      clearTimeout(this.expiryTimer);
    }
    const session = this.session;
    this.expiryTimer = setTimeout(() => {
      if (session === this.session && this.serverOpen) {
        this.server.stats.tokenExpiries += 1;
        this.closeFromServer(TOKEN_EXPIRED_ERROR);
      }
    }, TOKEN_TTL_MS);
  }

  private handle(event: string, args: unknown[]): void {
    if (event === RealtimeEvent.Leave) {
      const parsed = leavePayloadSchema.safeParse(args[0]);
      if (parsed.success) {
        this.rooms.delete(parsed.data.channel);
      }
      this.reply(event, args, { ok: true });
      return;
    }
    if (event === RealtimeEvent.Refresh) {
      this.server.stats.refreshAcks += 1;
      this.armExpiry();
      this.reply(event, args, {
        ok: true,
        expiresAt: Date.now() + TOKEN_TTL_MS,
      });
      return;
    }
    const parsed = joinPayloadSchema.safeParse(args[0]);
    if (
      event !== RealtimeEvent.Join ||
      !parsed.success ||
      typeof args.at(-1) !== "function"
    ) {
      return;
    }
    const { channel } = parsed.data;
    if (
      !this.rooms.has(channel) &&
      this.rooms.size >= SIGNAL_MAX_CHANNELS_PER_CONNECTION
    ) {
      this.server.stats.capRefusals += 1;
      this.reply(event, args, RATE_LIMITED_ACK);
      return;
    }
    this.rooms.add(channel);
    this.reply(event, args, { ok: true, channelId: channel });
  }

  private reply(event: string, args: unknown[], reply: unknown): void {
    const ack = args.at(-1);
    if (typeof ack !== "function") {
      return;
    }
    this.deliver(() => {
      if (event === RealtimeEvent.Join) {
        this.joinsInFlight -= 1;
      }
      ack(reply);
    });
  }

  private takeToken(): boolean {
    const at = Date.now();
    this.tokens = Math.min(
      SIGNAL_MESSAGE_BURST,
      this.tokens +
        (Math.max(0, at - this.refilledAt) * SIGNAL_MESSAGE_REFILL_PER_SECOND) /
          MS_PER_SECOND
    );
    this.refilledAt = at;
    if (this.tokens < 1) {
      return false;
    }
    this.tokens -= 1;
    return true;
  }

  private countRefusal(): boolean {
    const at = Date.now();
    if (at - this.refusalWindowStartedAt >= SIGNAL_FLOOD_WINDOW_MS) {
      this.refusalWindowStartedAt = at;
      this.refusedInWindow = 0;
    }
    this.refusedInWindow += 1;
    return this.refusedInWindow >= SIGNAL_FLOOD_MAX_REFUSALS;
  }

  private deliver(action: () => void): void {
    const session = this.session;
    setTimeout(() => {
      if (session === this.session) {
        action();
      }
    }, NETWORK_LATENCY_MS);
  }
}

const MS_PER_SECOND = 1000;

const RATE_LIMITED_ACK: JoinAck = {
  ok: false,
  code: RealtimeErrorCode.RateLimited,
};

const RATE_LIMITED_ERROR: ErrorPayload = {
  code: RealtimeErrorCode.RateLimited,
};

const TOKEN_EXPIRED_ERROR: ErrorPayload = {
  code: RealtimeErrorCode.TokenExpired,
};

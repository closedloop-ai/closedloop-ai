import type { BusClient } from "../../spike/redis-bus";

type Listener = (channel: Buffer, data: Buffer) => void;

export class FakeRedisBus {
  private readonly subscribers = new Map<string, Set<FakeClient>>();
  readonly locks = new Map<string, string>();
  readonly strings = new Map<string, { value: string; px: number }>();
  failLocks: Error | undefined;

  client(): BusClient {
    return new FakeClient(this) as unknown as BusClient;
  }

  subscribe(channel: string, client: FakeClient): void {
    const set = this.subscribers.get(channel) ?? new Set();
    set.add(client);
    this.subscribers.set(channel, set);
  }

  unsubscribe(channel: string, client: FakeClient): void {
    this.subscribers.get(channel)?.delete(client);
  }

  numsub(channel: string): number {
    return this.subscribers.get(channel)?.size ?? 0;
  }

  publish(channel: string, data: Buffer): number {
    const receivers = [...(this.subscribers.get(channel) ?? [])];
    for (const receiver of receivers) {
      setImmediate(() => receiver.deliver(channel, data));
    }
    return receivers.length;
  }

  acquire(key: string, value: string): number {
    if (this.failLocks) {
      throw this.failLocks;
    }
    if (this.locks.has(key)) {
      return 0;
    }
    this.locks.set(key, value);
    return 1;
  }

  setIfAbsent(key: string, value: string, px: number): "OK" | null {
    if (this.strings.has(key)) {
      return null;
    }
    this.strings.set(key, { value, px });
    return "OK";
  }

  release(key: string, value: string): number {
    if (this.locks.get(key) !== value) {
      return 0;
    }
    this.locks.delete(key);
    return 1;
  }
}

class FakeClient {
  readonly status = "ready";
  private readonly listeners: Listener[] = [];
  private readonly bus: FakeRedisBus;

  constructor(bus: FakeRedisBus) {
    this.bus = bus;
  }

  on(event: string, listener: Listener): this {
    if (event === "messageBuffer") {
      this.listeners.push(listener);
    }
    return this;
  }

  deliver(channel: string, data: Buffer): void {
    for (const listener of this.listeners) {
      listener(Buffer.from(channel), data);
    }
  }

  subscribe(channel: string, done: (error: Error | null) => void): void {
    this.bus.subscribe(channel, this);
    done(null);
  }

  unsubscribe(channel: string, done: (error: Error | null) => void): void {
    this.bus.unsubscribe(channel, this);
    done(null);
  }

  publish(channel: string, data: Buffer): Promise<number> {
    return Promise.resolve(this.bus.publish(channel, data));
  }

  pubsub(_subcommand: "NUMSUB", channel: string): Promise<[string, number]> {
    return Promise.resolve([channel, this.bus.numsub(channel)]);
  }

  defineCommand(): void {}

  acquireLock(_keys: number, key: string, value: string): Promise<number> {
    try {
      return Promise.resolve(this.bus.acquire(key, value));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  set(
    key: string,
    value: string,
    _px: "PX",
    milliseconds: number,
    _nx: "NX"
  ): Promise<"OK" | null> {
    return Promise.resolve(this.bus.setIfAbsent(key, value, milliseconds));
  }

  releaseLock(_keys: number, key: string, value: string): Promise<number> {
    return Promise.resolve(this.bus.release(key, value));
  }

  extendLock(): Promise<number> {
    return Promise.resolve(1);
  }

  disconnect(): void {}
}

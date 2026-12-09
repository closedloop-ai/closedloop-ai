type FakeProviderOptions = {
  url: string;
  name: string;
  token: () => Promise<string>;
};

export type FakeProviderRecord = {
  options: FakeProviderOptions;
  awareness: [string, unknown][];
  emit: (event: string, payload?: unknown) => void;
  calls: string[];
  sent: string[];
  socket: { status: string; configuration: { url: string } };
  reconnect: () => Promise<void>;
};

export const providers: FakeProviderRecord[] = [];

export const WebSocketStatus = {
  Connected: "connected",
  Disconnected: "disconnected",
} as const;

export class HocuspocusProvider {
  readonly awareness: [string, unknown][] = [];
  readonly calls: string[] = [];
  readonly sent: string[] = [];
  readonly configuration: {
    websocketProvider: { status: string; configuration: { url: string } };
  };
  readonly listeners = new Map<string, ((payload: unknown) => void)[]>();
  readonly options: FakeProviderOptions;

  constructor(options: FakeProviderOptions) {
    this.options = options;
    this.configuration = {
      websocketProvider: {
        status: WebSocketStatus.Connected,
        configuration: { url: options.url },
      },
    };
    providers.push({
      options,
      awareness: this.awareness,
      calls: this.calls,
      sent: this.sent,
      socket: this.configuration.websocketProvider,
      emit: (event, payload) => this.emit(event, payload),
      reconnect: async () => {
        this.emit("open");
        await this.sendToken();
        this.startSync();
      },
    });
  }

  emit(event: string, payload?: unknown) {
    for (const listener of this.listeners.get(event) ?? []) {
      listener(payload);
    }
  }

  on(event: string, listener: (payload: unknown) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }

  async sendToken() {
    this.calls.push("sendToken");
    try {
      this.sent.push(await this.options.token());
    } catch (error) {
      this.emit("authenticationFailed", {
        reason: `Failed to get token during sendToken(): ${error}`,
      });
    }
  }

  startSync() {
    this.calls.push("startSync");
  }

  disconnect() {
    this.calls.push("disconnect");
  }

  setAwarenessField(field: string, value: unknown) {
    this.awareness.push([field, value]);
  }

  destroy() {}
}

export type IpcHandler = (event: unknown, ...args: unknown[]) => unknown;

export type IpcRegistrar = {
  handle: (channel: string, listener: IpcHandler) => void;
  removeHandler: (channel: string) => void;
};

export type IpcRegistrarHarness = {
  registrar: IpcRegistrar;
  channels: () => string[];
  handler: (channel: string) => IpcHandler;
  invoke: (channel: string, event?: unknown, ...args: unknown[]) => unknown;
};

export const UNTRUSTED_SENDER: object = { id: "untrusted" };
export const TRUSTED_SENDER: object = { id: "trusted" };

export const UNTRUSTED_EVENT: { sender: unknown } = {
  sender: UNTRUSTED_SENDER,
};
export const TRUSTED_EVENT: { sender: unknown } = { sender: TRUSTED_SENDER };

export const UNTRUSTED_SENDER_ERROR = /untrusted sender/;

export function isTrustedSenderDouble(sender: unknown): boolean {
  return sender === TRUSTED_SENDER;
}

export function createIpcRegistrar(): IpcRegistrarHarness {
  const handlers = new Map<string, IpcHandler>();
  const order: string[] = [];
  return {
    registrar: {
      handle: (channel, listener) => {
        if (handlers.has(channel)) {
          throw new Error(
            `Attempted to register a second handler for '${channel}'`
          );
        }
        handlers.set(channel, listener);
        order.push(channel);
      },
      removeHandler: (channel) => {
        if (!handlers.delete(channel)) {
          return;
        }
        order.splice(order.indexOf(channel), 1);
      },
    },
    channels: () => [...order],
    handler: (channel) => {
      const listener = handlers.get(channel);
      if (!listener) {
        throw new Error(`No handler registered for '${channel}'`);
      }
      return listener;
    },
    invoke: (channel, event = TRUSTED_EVENT, ...args) => {
      const listener = handlers.get(channel);
      if (!listener) {
        throw new Error(`No handler registered for '${channel}'`);
      }
      return listener(event, ...args);
    },
  };
}

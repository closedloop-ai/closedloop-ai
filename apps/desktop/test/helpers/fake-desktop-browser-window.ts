import { EventEmitter } from "node:events";
import { vi } from "vitest";

export type FakeNativeEvent = {
  defaultPrevented: boolean;
  preventDefault: () => void;
};

export function fakeNativeEvent(): FakeNativeEvent {
  const event: FakeNativeEvent = {
    defaultPrevented: false,
    preventDefault: () => {
      event.defaultPrevented = true;
    },
  };
  return event;
}

export type FakeSend = { channel: string; args: unknown[] };

export class FakeWebContents extends EventEmitter {
  url = "";
  destroyed = false;
  frameDestroyed = false;
  readonly sent: FakeSend[] = [];
  readonly mainFrame = { isDestroyed: () => this.frameDestroyed };
  readonly setWindowOpenHandler = vi.fn();
  readonly downloadURL = vi.fn();

  getURL(): string {
    return this.url;
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  send(channel: string, ...args: unknown[]): void {
    this.sent.push({ channel, args });
  }
}

export class FakeBrowserWindow extends EventEmitter {
  readonly webContents = new FakeWebContents();
  readonly createOptions: unknown;
  destroyed = false;
  destroyError: unknown = null;
  captureError: unknown = null;
  bounds = { x: 10, y: 20, width: 800, height: 600 };
  maximized = false;
  fullScreen = false;
  readonly loadURL = vi.fn((url: string) => {
    this.webContents.url = url;
    return Promise.resolve();
  });
  readonly show = vi.fn();
  readonly focus = vi.fn();
  readonly setTitle = vi.fn();
  readonly maximize = vi.fn();
  readonly setFullScreen = vi.fn();

  constructor(createOptions: unknown) {
    super();
    this.createOptions = createOptions;
  }

  getNormalBounds(): { x: number; y: number; width: number; height: number } {
    if (this.captureError) {
      throw this.captureError;
    }
    return this.bounds;
  }

  isMaximized(): boolean {
    return this.maximized;
  }

  isFullScreen(): boolean {
    return this.fullScreen;
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    if (this.destroyError) {
      throw this.destroyError;
    }
    this.destroyed = true;
  }
}

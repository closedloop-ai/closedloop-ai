import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export type IpcMainInvokeEvent = {
  sender: unknown;
};

export type IpcMainInvokeHandler = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => unknown;

export type IpcMainEventListener = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => void;

const invokeHandlers = new Map<string, IpcMainInvokeHandler>();
const eventListeners = new Map<string, IpcMainEventListener>();
const duplicateRegistrations: string[] = [];
let electronAppIsPackaged = false;
let appQuitCalls = 0;
const appLifecycleCalls: string[] = [];

export const ipcMain = {
  handle(channel: string, handler: IpcMainInvokeHandler): void {
    recordRegistration(channel);
    invokeHandlers.set(channel, handler);
  },
  handleOnce(channel: string, handler: IpcMainInvokeHandler): void {
    recordRegistration(channel);
    invokeHandlers.set(channel, handler);
  },
  removeHandler(channel: string): void {
    invokeHandlers.delete(channel);
  },
  on(channel: string, listener: IpcMainEventListener): void {
    eventListeners.set(channel, listener);
  },
  removeListener(channel: string): void {
    eventListeners.delete(channel);
  },
};

export function registeredInvokeHandler(channel: string): IpcMainInvokeHandler {
  const handler = invokeHandlers.get(channel);
  if (handler === undefined) {
    throw new Error(
      `No ipcMain handler registered for "${channel}" (registered: ${[...invokeHandlers.keys()].join(", ") || "none"})`
    );
  }
  return handler;
}

export function resetElectronModuleStub(): void {
  invokeHandlers.clear();
  eventListeners.clear();
  duplicateRegistrations.length = 0;
  rendererInvokedChannels.length = 0;
  rendererInvokedArgs.length = 0;
  exposedMainWorldApis.clear();
  installedApplicationMenu = null;
  electronAppIsPackaged = false;
  appQuitCalls = 0;
  appLifecycleCalls.length = 0;
  shellOpenPathCalls.length = 0;
  shellOpenExternalCalls.length = 0;
}

export type StubMenuItem = {
  label?: string;
  type?: string;
  role?: string;
  checked?: boolean;
  click?: (item: { checked: boolean }) => void;
  submenu?: StubMenuItem[];
};

let installedApplicationMenu: StubMenuItem[] | null = null;

export const Menu = {
  buildFromTemplate(template: StubMenuItem[]): StubMenuItem[] {
    return template;
  },
  setApplicationMenu(menu: StubMenuItem[] | null): void {
    installedApplicationMenu = menu;
  },
};

export function installedMenu(): StubMenuItem[] | null {
  return installedApplicationMenu;
}

export const app = {
  get isPackaged(): boolean {
    return electronAppIsPackaged;
  },
  getName(): string {
    return "Closedloop";
  },
  getPath(name: string): string {
    if (name === "home") {
      return homedir();
    }
    return join(tmpdir(), `closedloop-electron-stub-${name}`);
  },
  getVersion(): string {
    return STUB_APP_VERSION;
  },
  quit(): void {
    appQuitCalls += 1;
  },
  relaunch(): void {
    appLifecycleCalls.push("relaunch");
  },
  exit(code?: number): void {
    appLifecycleCalls.push(`exit:${code ?? 0}`);
  },
};

export function setElectronAppIsPackaged(isPackaged: boolean): void {
  electronAppIsPackaged = isPackaged;
}

export function electronAppLifecycleCalls(): readonly string[] {
  return [...appLifecycleCalls];
}

export function electronAppQuitCallCount(): number {
  return appQuitCalls;
}

const shellOpenPathCalls: string[] = [];
const shellOpenExternalCalls: string[] = [];

export const shell = {
  openPath(target: string): Promise<string> {
    shellOpenPathCalls.push(target);
    return Promise.resolve("");
  },
  openExternal(url: string): Promise<void> {
    shellOpenExternalCalls.push(url);
    return Promise.resolve();
  },
};

export function openedPaths(): readonly string[] {
  return [...shellOpenPathCalls];
}

export function openedExternalUrls(): readonly string[] {
  return [...shellOpenExternalCalls];
}

const rendererInvokedChannels: string[] = [];
const rendererInvokedArgs: unknown[][] = [];
const exposedMainWorldApis = new Map<string, Record<string, unknown>>();

export const ipcRenderer = {
  invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    rendererInvokedChannels.push(channel);
    rendererInvokedArgs.push(args);
    return Promise.resolve(undefined);
  },
  send(_channel: string, ..._args: unknown[]): void {},
  on(_channel: string, _listener: (...args: never[]) => void): void {},
  removeListener(
    _channel: string,
    _listener: (...args: never[]) => void
  ): void {},
};

export const contextBridge = {
  exposeInMainWorld(key: string, api: Record<string, unknown>): void {
    exposedMainWorldApis.set(key, api);
  },
};

export function exposedMainWorldApi(key: string): Record<string, unknown> {
  const api = exposedMainWorldApis.get(key);
  if (api === undefined) {
    throw new Error(
      `No contextBridge.exposeInMainWorld("${key}") call recorded (exposed: ${[...exposedMainWorldApis.keys()].join(", ") || "none"})`
    );
  }
  return api;
}

export function rendererInvokeChannels(): string[] {
  return [...rendererInvokedChannels];
}

export function rendererInvokeArgsFor(channel: string): unknown[][] {
  return rendererInvokedArgs.filter(
    (_args, index) => rendererInvokedChannels[index] === channel
  );
}

export function duplicateRegisteredChannels(): string[] {
  return [...duplicateRegistrations];
}

function recordRegistration(channel: string): void {
  if (invokeHandlers.has(channel)) {
    duplicateRegistrations.push(channel);
  }
}

export function registeredInvokeChannels(): string[] {
  return [...invokeHandlers.keys()];
}

export const STUB_APP_VERSION = "0.0.0-electron-stub";

export default { app, contextBridge, ipcMain, ipcRenderer, Menu, shell };

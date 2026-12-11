import path from "node:path";
import { Menu, nativeImage, Tray } from "electron";
import { resolveResourcesDir } from "./resources-dir.js";

export type TrayState = "starting" | "ready" | "degraded" | "error";

export type DesktopTrayHandlers = {
  onOpen?: () => void;
  onOpenClaudeDashboard?: () => void;
};

export type DesktopTrayOptions = {
  golden?: boolean;
};

const TRAY_STATE_TOOLTIP: Record<TrayState, string> = {
  starting: "Starting Symphony Desktop Client",
  ready: "Symphony Desktop Client is ready",
  degraded: "Symphony Desktop Client is running with degraded cloud status",
  error: "Symphony Desktop Client encountered a startup error",
};

export class DesktopTray {
  private readonly golden: boolean;
  private tray: Tray | null = null;
  private state: TrayState = "starting";
  private handlers: DesktopTrayHandlers = {};

  constructor(options?: DesktopTrayOptions) {
    this.golden = options?.golden ?? false;
  }

  init(handlers?: DesktopTrayHandlers): void {
    if (this.tray) {
      return;
    }
    this.handlers = handlers ?? {};

    const icon = createTrayIcon();
    this.tray = new Tray(icon);
    this.setState("starting");
    this.refreshContextMenu();
  }

  setState(state: TrayState, details?: string): void {
    this.state = state;
    if (!this.tray) {
      return;
    }

    const message = this.buildTooltip(
      details ?? TRAY_STATE_TOOLTIP[this.state]
    );
    this.tray.setToolTip(message);
    this.refreshContextMenu();
  }

  dispose(): void {
    if (!this.tray) {
      return;
    }

    this.tray.destroy();
    this.tray = null;
  }

  private refreshContextMenu(): void {
    if (!this.tray) {
      return;
    }

    const openLabelBase = "Open ClosedLoop";
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: this.golden ? `${openLabelBase} (GOLDEN)` : openLabelBase,
          click: () => {
            this.handlers.onOpen?.();
          },
        },
        {
          label: "Open Agent Dashboard",
          click: () => {
            this.handlers.onOpenClaudeDashboard?.();
          },
        },
        { type: "separator" },
        { label: "Quit", role: "quit" },
      ])
    );
  }

  private buildTooltip(base: string): string {
    return this.golden ? `${base} (GOLDEN)` : base;
  }
}

function createTrayIcon() {
  const icon = nativeImage.createFromPath(
    path.join(resolveResourcesDir(), "trayIconTemplate.png")
  );
  if (process.platform === "darwin") {
    icon.setTemplateImage(true);
  }
  return icon;
}

import {
  createReadStream,
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  app,
  type BrowserWindow,
  protocol,
  screen,
  type WebContents,
} from "electron";
import { CONTENT_SECURITY_POLICY_HEADER } from "../shared/content-security-policy.js";
import { DesktopRendererEventChannel } from "../shared/desktop-renderer-event-channel.js";
import { RendererReadyPhase } from "../shared/renderer-ready-phase.js";
import {
  APP_RENDERER_HOST,
  APP_RENDERER_ORIGIN,
  APP_SCHEME,
} from "./app-scheme.js";
import { activateAfterSignIn } from "./auth/activate-after-sign-in.js";
import { resolveDevRendererUrlWithBridgeToken } from "./browser-bridge-host-token.js";
import {
  corsHeadersForDevOrigin,
  DOCUMENT_ASSET_PATH_PREFIX,
  serveDocumentAsset,
} from "./ipc/document-asset-proxy.js";
import {
  evaluateFrameRecovery,
  evaluateRenderProcessGone,
  isFrameDisposed,
  isRendererWindowGone,
  isTrustedRendererSender,
  sendToRendererWindow,
} from "./ipc/renderer-ipc.js";
import {
  createDesktopBrowserWindow,
  GOLDEN_WINDOW_TITLE,
} from "./lifecycle/create-desktop-browser-window.js";
import {
  InitialWindowRevealGate,
  WindowRevealReason,
  WindowShowIntent,
} from "./lifecycle/initial-window-reveal-gate.js";
import {
  attemptRendererDelivery,
  completeRendererNavigationReady,
  prepareRendererRouteOpen,
  type RendererDelivery,
  RendererEventDelivery,
} from "./lifecycle/renderer-event-delivery.js";
import { installRendererNavigationGuards } from "./lifecycle/renderer-navigation-guards.js";
import { RendererRecoveryListeners } from "./lifecycle/renderer-recovery-listeners.js";
import {
  applyWindowPresentation,
  clampWindowBounds,
  type RendererWindowSessionState,
  rendererHashFromUrl,
  rendererUrlWithHash,
  tryCaptureRendererWindowSessionState,
  tryDestroyRendererWindow,
} from "./lifecycle/renderer-window-session-state.js";
import {
  isWindowRevealSuppressed,
  recordSuppressedAppActivation,
} from "./lifecycle/window-reveal-suppression.js";
import { gatewayLog } from "./logging/gateway-logger.js";
import { resolveTranscriptAllowedOrigin } from "./renderer-dev-url.js";
import { loadRendererContent } from "./renderer-load.js";
import {
  createRendererHealthReporter,
  type RendererHealthReporter,
} from "./telemetry/renderer-health-telemetry.js";
import {
  resolveCachedTranscriptFile,
  resolveTranscriptCacheDir,
  TRANSCRIPT_APP_PATH_PREFIX,
} from "./transcript/transcript-read-cache.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const RENDERER_DIR = path.resolve(__dirname, "..", "renderer");
const DESIGN_RENDERER_DIR = path.join(RENDERER_DIR, "design-system");
const ASSETS_RENDERER_DIR = path.join(RENDERER_DIR, "assets");
const DESIGN_RENDERER_URL = `${APP_RENDERER_ORIGIN}/design-system/index.html`;
const APP_PROTOCOL = APP_SCHEME;

let appProtocolRegistered = false;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json",
};

const APP_PROTOCOL_EXTENSIONS = new Set(Object.keys(MIME_TYPES));

function mimeType(ext: string): string {
  return MIME_TYPES[ext] ?? "application/octet-stream";
}

function registerAppProtocol(): void {
  if (appProtocolRegistered) {
    return;
  }

  protocol.handle(APP_PROTOCOL, (request) => {
    return serveAppProtocolAsset(request);
  });
  appProtocolRegistered = true;
}

function serveAppProtocolAsset(request: Request): Response | Promise<Response> {
  const corsHeaders = corsHeadersForDevOrigin(request);

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  if (
    url.protocol !== `${APP_PROTOCOL}:` ||
    url.hostname !== APP_RENDERER_HOST
  ) {
    return new Response("Not found", { status: 404 });
  }

  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(url.pathname);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  if (decodedPathname.includes("\0") || decodedPathname.includes("\\")) {
    return new Response("Not found", { status: 404 });
  }

  if (
    request.method !== "GET" &&
    !decodedPathname.startsWith(DOCUMENT_ASSET_PATH_PREFIX)
  ) {
    return new Response("Method not allowed", { status: 405 });
  }

  if (decodedPathname.startsWith(TRANSCRIPT_APP_PATH_PREFIX)) {
    return serveTranscriptAsset(decodedPathname, request.headers.get("Origin"));
  }

  if (decodedPathname.startsWith(DOCUMENT_ASSET_PATH_PREFIX)) {
    return serveDocumentAsset(request, corsHeaders);
  }
  const assetRoot = resolveAppProtocolRoot(decodedPathname);
  if (!assetRoot) {
    return new Response("Not found", { status: 404 });
  }

  const relativePath = decodedPathname.replace(/^\//, "");
  const pathParts = relativePath.split("/");
  if (pathParts.includes("..") || path.isAbsolute(relativePath)) {
    return new Response("Forbidden", { status: 403 });
  }

  const filePath = path.resolve(RENDERER_DIR, relativePath);
  if (!isPathInside(filePath, assetRoot)) {
    return new Response("Forbidden", { status: 403 });
  }

  const ext = path.extname(filePath).toLowerCase();
  if (!APP_PROTOCOL_EXTENSIONS.has(ext)) {
    return new Response("Not found", { status: 404 });
  }

  if (!existsSync(filePath)) {
    return new Response("Not found", { status: 404 });
  }

  let realRoot: string;
  let realFile: string;
  try {
    realRoot = realpathSync(assetRoot);
    realFile = realpathSync(filePath);
    if (!(statSync(realFile).isFile() && isPathInside(realFile, realRoot))) {
      return new Response("Forbidden", { status: 403 });
    }
  } catch {
    return new Response("Not found", { status: 404 });
  }

  const data = readFileSync(realFile);
  const headers: Record<string, string> = {
    "Content-Type": mimeType(ext),
    ...corsHeaders,
  };
  if (ext === ".html") {
    headers["Content-Security-Policy"] = CONTENT_SECURITY_POLICY_HEADER;
  }
  return new Response(data, { status: 200, headers });
}

function resolveAppProtocolRoot(pathname: string): string | null {
  if (pathname.startsWith("/design-system/")) {
    return DESIGN_RENDERER_DIR;
  }
  if (pathname.startsWith("/assets/")) {
    return ASSETS_RENDERER_DIR;
  }
  return null;
}

function serveTranscriptAsset(
  pathname: string,
  requestOrigin: string | null
): Response {
  const allowedOrigin = resolveTranscriptAllowedOrigin(requestOrigin);
  const corsHeaders: Record<string, string> = allowedOrigin
    ? {
        "Access-Control-Allow-Origin": allowedOrigin,
        Vary: "Origin",
      }
    : {};

  const resolved = resolveCachedTranscriptFile(
    resolveTranscriptCacheDir(app.getPath("userData")),
    pathname
  );
  if (!resolved) {
    return new Response("Not found", { status: 404, headers: corsHeaders });
  }
  const body = Readable.toWeb(
    createReadStream(resolved.filePath)
  ) as unknown as ReadableStream<Uint8Array>;
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson",
      "Content-Length": String(resolved.size),
      "Cache-Control": "no-store",
      ...corsHeaders,
    },
  });
}

export type DesktopWindowOptions = {
  golden?: boolean;
  waitForInitialRevealReadiness?: () => Promise<WindowRevealReason>;
  onRendererMounted?: () => void;
  onRendererReleased?: () => void;
  onRendererNavigationReady?: () => void;
};

export class DesktopWindow {
  private readonly golden: boolean;
  private readonly revealSuppressed: boolean;
  private browserWindow: BrowserWindow | null = null;
  private disposing = false;
  private quitting = false;
  private allowedRendererUrl: string | null = null;
  private initiallyShown = false;
  private readonly initialShowResolvers = new Set<() => void>();
  private readonly revealGate: InitialWindowRevealGate;
  private readonly onRendererMounted?: () => void;
  private readonly onRendererReleased?: () => void;
  private readonly onRendererNavigationReady?: () => void;
  private readonly rendererEvents = new RendererEventDelivery();
  private rendererGeneration = 0;
  private rendererWindowState: RendererWindowSessionState | null = null;
  private pendingNativePresentation: RendererWindowSessionState | null = null;
  private nextRendererHash: string | null = null;
  private suspending = false;
  private crashReloadTimestamps: number[] = [];
  private readonly rendererHealth: RendererHealthReporter;
  private readonly recoveryListeners = new RendererRecoveryListeners();
  private recovering = false;

  constructor(options?: DesktopWindowOptions) {
    this.golden = options?.golden ?? false;
    this.revealSuppressed = isWindowRevealSuppressed(process.argv, {
      isPackaged: app.isPackaged,
    });
    this.onRendererMounted = options?.onRendererMounted;
    this.onRendererReleased = options?.onRendererReleased;
    this.onRendererNavigationReady = options?.onRendererNavigationReady;
    this.rendererHealth = createRendererHealthReporter({
      getReloadsInWindow: () => this.crashReloadTimestamps.length,
      isTearingDown: () => this.disposing || this.quitting || this.suspending,
      getRecoveredLoadUrl: () =>
        resolveDevRendererUrlWithBridgeToken(process.argv, {
          isPackaged: app.isPackaged,
        }),
    });
    const waitForInitialRevealReadiness =
      options?.waitForInitialRevealReadiness ??
      (() => Promise.resolve(WindowRevealReason.RendererReady));
    this.revealGate = new InitialWindowRevealGate({
      waitForReadiness: waitForInitialRevealReadiness,
      reveal: (reason) => this.showInitialWindow(reason),
      onReadinessError: (message) =>
        gatewayLog.warn(
          "startup",
          `Initial window readiness wait failed, revealing anyway: ${message}`
        ),
    });
  }

  init(): void {
    this.ensureWindow();
  }

  private ensureWindow(): BrowserWindow | null {
    if (this.disposing || this.quitting) {
      return null;
    }
    if (this.browserWindow && !this.browserWindow.isDestroyed()) {
      return this.browserWindow;
    }

    const generation = this.rendererGeneration + 1;
    this.rendererGeneration = generation;
    this.rendererEvents.startGeneration();
    const restoredState = this.rendererWindowState;
    const restoredBounds = restoredState
      ? clampWindowBounds(
          restoredState.bounds,
          screen.getDisplayMatching(restoredState.bounds).workArea
        )
      : null;
    const initialHash = this.nextRendererHash ?? restoredState?.hash ?? "";
    this.pendingNativePresentation = restoredState;
    this.rendererWindowState = null;
    this.nextRendererHash = null;
    this.allowedRendererUrl = null;
    const browserWindow = createDesktopBrowserWindow({
      bounds: restoredBounds,
      golden: this.golden,
      preloadPath: path.join(__dirname, "preload-design-system.cjs"),
      revealSuppressed: this.revealSuppressed,
    });
    this.browserWindow = browserWindow;
    browserWindow.on("close", (event) => {
      if (!this.isCurrentWindow(browserWindow, generation)) {
        return;
      }
      if (this.disposing || this.quitting) {
        return;
      }
      event.preventDefault();
      this.suspendRenderer(browserWindow, generation);
    });
    installRendererNavigationGuards({
      browserWindow,
      isAllowedNavigation: (url) => this.isAllowedNavigation(url),
      isCurrentWindow: () => this.isCurrentWindow(browserWindow, generation),
    });
    this.installRenderProcessRecovery(browserWindow, generation);
    this.installFrameDisposalRecovery(browserWindow, generation);
    this.rendererHealth.installListeners(browserWindow.webContents);
    this.installGoldenTitle(browserWindow, generation);

    void this.loadContent(browserWindow, generation, initialHash).catch(
      (error) => {
        if (!this.isCurrentWindow(browserWindow, generation)) {
          return;
        }
        gatewayLog.error(
          "renderer-load",
          `Initial renderer load failed unexpectedly: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    );
    return browserWindow;
  }

  private isCurrentWindow(
    browserWindow: BrowserWindow,
    generation: number
  ): boolean {
    return (
      this.rendererGeneration === generation &&
      this.browserWindow === browserWindow &&
      !browserWindow.isDestroyed()
    );
  }

  private async loadContent(
    browserWindow: BrowserWindow,
    generation: number,
    hash = ""
  ): Promise<void> {
    const devRendererUrl = resolveDevRendererUrlWithBridgeToken(process.argv, {
      isPackaged: app.isPackaged,
    });

    await loadRendererContent({
      devRendererUrl: devRendererUrl
        ? rendererUrlWithHash(devRendererUrl, hash)
        : null,
      bundledRendererUrl: rendererUrlWithHash(DESIGN_RENDERER_URL, hash),
      loadUrl: (url) => {
        if (!this.isCurrentWindow(browserWindow, generation)) {
          return Promise.resolve();
        }
        return browserWindow.loadURL(url);
      },
      allowRendererUrl: (url) => {
        if (this.isCurrentWindow(browserWindow, generation)) {
          this.allowRendererUrl(url);
        }
      },
      registerAppProtocol,
      log: gatewayLog,
    });
  }

  private installRenderProcessRecovery(
    browserWindow: BrowserWindow,
    generation: number
  ): void {
    browserWindow.webContents.on("render-process-gone", (_event, details) => {
      if (!this.isCurrentWindow(browserWindow, generation)) {
        return;
      }
      if (this.recovering) {
        gatewayLog.warn(
          "renderer-recovery",
          `Renderer process gone (reason=${details.reason}); skipping — recovery already in flight`
        );
        return;
      }
      const decision = evaluateRenderProcessGone({
        reason: details.reason,
        disposing: this.disposing,
        quitting: this.quitting,
        now: Date.now(),
        reloadTimestamps: this.crashReloadTimestamps,
      });
      this.crashReloadTimestamps = decision.reloadTimestamps;
      if (!decision.reload) {
        gatewayLog.warn(
          "renderer-recovery",
          `Renderer process gone (reason=${details.reason}); not reloading`
        );
        if (decision.budgetExhausted) {
          this.rendererHealth.reportReloadBudgetExhausted(
            decision.reloadTimestamps.length
          );
        }
        return;
      }
      gatewayLog.warn(
        "renderer-recovery",
        `Renderer process gone (reason=${details.reason}); reloading (attempt ${this.crashReloadTimestamps.length})`
      );
      this.recovering = true;
      this.rendererEvents.startGeneration();
      void this.loadContent(
        browserWindow,
        generation,
        rendererHashFromUrl(browserWindow.webContents.getURL())
      )
        .catch((error) => {
          gatewayLog.error(
            "renderer-recovery",
            `Reload after render-process-gone failed: ${error instanceof Error ? error.message : String(error)}`
          );
        })
        .finally(() => {
          if (this.isCurrentWindow(browserWindow, generation)) {
            this.recovering = false;
          }
        });
    });
  }

  private installFrameDisposalRecovery(
    browserWindow: BrowserWindow,
    generation: number
  ): void {
    const triggerFrameCheck = (): void => {
      void this.checkFrameHealthAndRecover(browserWindow, generation);
    };

    browserWindow.on("focus", triggerFrameCheck);
    browserWindow.on("show", triggerFrameCheck);

    this.recoveryListeners.install(triggerFrameCheck);
  }

  private installGoldenTitle(
    browserWindow: BrowserWindow,
    generation: number
  ): void {
    if (!this.golden) {
      return;
    }

    browserWindow.webContents.on("did-finish-load", () => {
      if (this.isCurrentWindow(browserWindow, generation)) {
        browserWindow.setTitle(GOLDEN_WINDOW_TITLE);
      }
    });
    browserWindow.on("page-title-updated", (event) => {
      event.preventDefault();
      if (this.isCurrentWindow(browserWindow, generation)) {
        browserWindow.setTitle(GOLDEN_WINDOW_TITLE);
      }
    });
  }

  private async checkFrameHealthAndRecover(
    browserWindow: BrowserWindow,
    generation: number
  ): Promise<void> {
    if (!this.isCurrentWindow(browserWindow, generation)) {
      return;
    }
    const result = evaluateFrameRecovery({
      window: browserWindow,
      disposing: this.disposing,
      quitting: this.quitting,
      recovering: this.recovering,
      now: Date.now(),
      reloadTimestamps: this.crashReloadTimestamps,
    });
    this.crashReloadTimestamps = result.reloadTimestamps;

    if (!result.shouldReload) {
      if (!browserWindow.isDestroyed() && isFrameDisposed(browserWindow)) {
        gatewayLog.warn(
          "renderer-recovery",
          "Render frame disposed; not reloading (breaker tripped or recovery in flight)"
        );
      }
      if (result.budgetExhausted) {
        this.rendererHealth.reportReloadBudgetExhausted(
          result.reloadTimestamps.length
        );
      }
      return;
    }

    gatewayLog.warn(
      "renderer-recovery",
      `Render frame disposed; reloading (attempt ${this.crashReloadTimestamps.length})`
    );
    this.recovering = true;
    this.rendererEvents.startGeneration();
    try {
      await this.loadContent(
        browserWindow,
        generation,
        rendererHashFromUrl(browserWindow.webContents.getURL())
      );
    } catch (error) {
      gatewayLog.error(
        "renderer-recovery",
        `Reload after frame disposal failed: ${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      if (this.isCurrentWindow(browserWindow, generation)) {
        this.recovering = false;
      }
    }
  }

  private isAllowedNavigation(url: string): boolean {
    if (!this.allowedRendererUrl) {
      return false;
    }
    try {
      return new URL(url).href === this.allowedRendererUrl;
    } catch {
      return false;
    }
  }

  private allowRendererUrl(url: string): void {
    this.allowedRendererUrl = new URL(url).href;
  }

  getWindow(): BrowserWindow | null {
    return this.browserWindow;
  }

  sendToRenderer(channel: string, ...args: unknown[]): boolean {
    const delivery = this.rendererEvents.record(channel, args);
    if (!delivery) {
      return false;
    }
    return this.deliverRendererEvent(delivery);
  }

  show(intent: WindowShowIntent = WindowShowIntent.UserRequested): void {
    if (!this.ensureWindow()) {
      return;
    }
    this.revealGate.requestShow(intent, () => {
      this.presentWindow({ focus: true });
    });
  }

  showRoute(
    route: string,
    intent: WindowShowIntent = WindowShowIntent.UserRequested
  ): void {
    const { initialHash, queuedRoute } = prepareRendererRouteOpen(
      this.rendererEvents,
      Boolean(this.browserWindow && !this.browserWindow.isDestroyed()),
      route
    );
    this.nextRendererHash = initialHash ?? this.nextRendererHash;
    if (queuedRoute) {
      this.sendToRenderer(DesktopRendererEventChannel.NavigateTab, queuedRoute);
    }
    this.show(intent);
  }

  returnFromBrowserSignIn(): void {
    this.show();
    activateAfterSignIn({
      window: this.browserWindow,
      activateApp: () => this.activateApp(),
    });
  }

  private activateApp(): void {
    if (this.revealSuppressed) {
      recordSuppressedAppActivation();
      return;
    }
    app.focus({ steal: true });
  }

  private presentWindow({ focus }: { focus: boolean }): void {
    if (this.revealSuppressed) {
      return;
    }
    const browserWindow = this.browserWindow;
    if (!browserWindow || browserWindow.isDestroyed()) {
      return;
    }
    const nativePresentation = this.pendingNativePresentation;
    this.pendingNativePresentation = null;
    applyWindowPresentation(browserWindow, nativePresentation);
    browserWindow.show();
    if (focus) {
      browserWindow.focus();
    }
  }

  handleRendererReady(sender: WebContents, phase: RendererReadyPhase): void {
    if (!this.isTrustedSender(sender)) {
      return;
    }

    if (phase === RendererReadyPhase.Mounted) {
      this.onRendererMounted?.();
    }
    if (phase === RendererReadyPhase.NavigationReady) {
      completeRendererNavigationReady(
        this.rendererEvents,
        (delivery) => {
          this.deliverRendererEvent(delivery);
        },
        () => this.onRendererNavigationReady?.()
      );
    }
    this.revealGate.requestReveal();
  }

  isTrustedSender(sender: WebContents): boolean {
    return isTrustedRendererSender(this.browserWindow, sender);
  }

  isRendererWindowGone(): boolean {
    return isRendererWindowGone(this.browserWindow);
  }

  whenInitiallyShown(): Promise<void> {
    if (this.initiallyShown) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this.initialShowResolvers.add(resolve);
    });
  }

  setQuitting(): void {
    this.quitting = true;
  }

  dispose(): void {
    this.disposing = true;
    this.recoveryListeners.dispose();
    this.recovering = false;
    this.crashReloadTimestamps = [];
    this.rendererHealth.dispose();
    this.rendererEvents.dispose();
    this.browserWindow?.destroy();
    this.browserWindow = null;
    this.allowedRendererUrl = null;
    this.initiallyShown = false;
    this.revealGate.reset();
    this.disposing = false;
  }

  private suspendRenderer(
    browserWindow: BrowserWindow,
    generation: number
  ): void {
    if (!this.isCurrentWindow(browserWindow, generation)) {
      return;
    }
    const allowedRendererUrl = this.allowedRendererUrl;
    this.suspending = true;
    try {
      const capture = tryCaptureRendererWindowSessionState(browserWindow);
      if (capture.state) {
        this.rendererWindowState = capture.state;
      } else {
        gatewayLog.warn(
          "renderer-suspension",
          `Unable to capture renderer window state: ${capture.error instanceof Error ? capture.error.message : String(capture.error)}`
        );
      }
      this.browserWindow = null;
      this.allowedRendererUrl = null;
      const destroyError = tryDestroyRendererWindow(browserWindow);
      if (destroyError) {
        gatewayLog.error(
          "renderer-suspension",
          `Unable to destroy renderer window: ${destroyError instanceof Error ? destroyError.message : String(destroyError)}`
        );
        this.browserWindow = browserWindow;
        this.allowedRendererUrl = allowedRendererUrl;
        return;
      }
      this.initiallyShown = false;
      this.recovering = false;
      this.crashReloadTimestamps = [];
      this.rendererEvents.startGeneration();
      this.revealGate.reset();
      this.recoveryListeners.dispose();
      this.rendererHealth.dispose();
      this.onRendererReleased?.();
    } finally {
      this.suspending = false;
    }
  }

  private deliverRendererEvent(delivery: RendererDelivery): boolean {
    return attemptRendererDelivery(this.rendererEvents, delivery, (pending) =>
      sendToRendererWindow(this.browserWindow, pending.channel, ...pending.args)
    );
  }

  private showInitialWindow(reason: WindowRevealReason): void {
    if (this.initiallyShown) {
      return;
    }

    this.initiallyShown = true;
    gatewayLog.info("startup", `Desktop window visible reason=${reason}`);
    this.presentWindow({ focus: false });
    for (const resolve of this.initialShowResolvers) {
      resolve();
    }
    this.initialShowResolvers.clear();
  }
}

function isPathInside(candidate: string, root: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative === "" || !(relative.startsWith("..") || path.isAbsolute(relative))
  );
}

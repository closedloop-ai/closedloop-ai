import { app, dialog, nativeTheme, protocol, session } from "electron";
import { DesktopApplication } from "./app.js";
import { APP_SCHEME_PRIVILEGES } from "./app-scheme.js";
import { consumeBrowserBridgeHostToken } from "./browser-bridge-host-token.js";
import { startHarnessResultRetentionSweep } from "./cost/harness-result-retention-sweep.js";
import { handleActivateEvent } from "./lifecycle/app-lifecycle.js";
import {
  createDeepLinkListeners,
  registerDeepLinkProtocolClient,
  reportInitialDeepLink,
} from "./lifecycle/deep-link.js";
import { acquireDesktopInstanceLock } from "./lifecycle/desktop-instance-lock-gate.js";
import {
  handleUncaughtException,
  handleUnhandledRejection,
  showStartupCrashDialog,
} from "./lifecycle/error-handlers.js";
import { notifyFatalExit } from "./lifecycle/fatal-exit-notice.js";
import { showInstanceLockHeldNotice } from "./lifecycle/instance-lock-held-notice.js";
import { showNativeErrorBox } from "./lifecycle/native-error-box.js";
import { createBeforeQuitHandler } from "./lifecycle/shutdown-lifecycle.js";
import { migrateLegacyUserDataDirectory } from "./lifecycle/userdata-migration.js";
import {
  ConsoleChannel,
  gatewayLog,
  installConsoleStreamErrorGuard,
} from "./logging/gateway-logger.js";
import {
  getMainLogFilePath,
  initializePersistentLogging,
} from "./logging/persistent-log.js";
import {
  startMainContentTracing,
  startMainProfiling,
  withProfilingExit,
} from "./profiling/main-profiling-session.js";
import { installAppContentSecurityPolicy } from "./settings/content-security-policy.js";
import {
  type GoldenModeConfig,
  resolveGoldenModeConfig,
} from "./settings/golden-mode.js";
import { processExceptionTelemetryBridge } from "./telemetry/process-exception-telemetry-bridge.js";

const sharedDialogDeps = {
  showDialog: showNativeErrorBox,
  getLogFilePath: () => getMainLogFilePath(),
};

export function run(): void {
  consumeBrowserBridgeHostToken();
  app.setName("Closedloop");
  if (process.platform === "linux") {
    app.commandLine.appendSwitch("class", "Closedloop");
  }
  if (process.platform === "win32") {
    app.setAppUserModelId("ai.closedloop.desktop");
  }

  gatewayLog.info(
    "startup",
    `Desktop launch: pid=${process.pid} platform=${process.platform}`
  );

  if (!app.requestSingleInstanceLock()) {
    gatewayLog.info(
      "startup",
      "another Closedloop instance holds the single-instance lock; quitting this launch"
    );
    initializeLoggingForCurrentProfile();
    app.quit();
    return;
  }

  const instanceLock = acquireDesktopInstanceLock({
    argv: process.argv,
    isPackaged: app.isPackaged,
    log: {
      info: (message) => gatewayLog.info("startup", message),
      warn: (message) => gatewayLog.warn("startup", message),
    },
  });
  if (!instanceLock.proceed) {
    initializeLoggingForCurrentProfile();
    showInstanceLockHeldNotice(instanceLock.holder, {
      argv: process.argv,
      isPackaged: app.isPackaged,
      whenReady: () => app.whenReady(),
      showMessageBox: (options) => dialog.showMessageBox(options),
      writeStderr: (text) => {
        process.stderr.write(text);
      },
    })
      .catch((error: unknown) => {
        gatewayLog.warn(
          "startup",
          `instance lock notice failed: ${error instanceof Error ? error.message : String(error)}`
        );
      })
      .finally(() => app.exit(1));
    return;
  }
  const heldInstanceLock = instanceLock.lock;
  if (heldInstanceLock) {
    app.on("quit", () => heldInstanceLock.release());
  }

  startMainProfiling();

  const realUserDataDir = app.getPath("userData");
  let golden: GoldenModeConfig | null;
  try {
    golden = resolveGoldenModeConfig(process.env, { realUserDataDir });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "invalid golden mode config";
    showNativeErrorBox("Closedloop golden mode configuration error", message);
    initializeLoggingForCurrentProfile();
    app.exit(1);
    return;
  }

  if (golden) {
    app.setPath("userData", golden.userDataDir);
  } else {
    try {
      migrateLegacyUserDataDirectory({
        appDataPath: app.getPath("appData"),
        userDataPath: app.getPath("userData"),
        appName: app.getName(),
        log: (message) => gatewayLog.info("userdata-migration", message),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "unknown migration error";
      gatewayLog.warn(
        "userdata-migration",
        `userData migration failed: ${message}`
      );
    }
  }
  initializeLoggingForCurrentProfile();
  app.setAboutPanelOptions({
    applicationName: golden ? "Closedloop (GOLDEN)" : "Closedloop",
    applicationVersion: app.getVersion(),
  });

  installConsoleStreamErrorGuard([
    { channel: ConsoleChannel.Stdout, stream: process.stdout },
    { channel: ConsoleChannel.Stderr, stream: process.stderr },
  ]);

  process.on("uncaughtException", (err) => {
    void handleUncaughtException(err, {
      emitException: (error) =>
        processExceptionTelemetryBridge.emitProcessException(error),
      flushTelemetry: () => processExceptionTelemetryBridge.flushTelemetry(),
      log: (msg) => gatewayLog.error("uncaught", msg),
      exit: (code) => app.exit(code),
      beginShutdown: notifyFatalExit,
      ...sharedDialogDeps,
    });
  });

  process.on("unhandledRejection", (reason) => {
    void handleUnhandledRejection(reason, {
      emitException: (error) =>
        processExceptionTelemetryBridge.emitProcessException(error),
      flushTelemetry: () => processExceptionTelemetryBridge.flushTelemetry(),
      log: (msg) => gatewayLog.warn("unhandled-rejection", msg),
      exit: (code) => app.exit(code),
      beginShutdown: notifyFatalExit,
      ...sharedDialogDeps,
    });
  });

  protocol.registerSchemesAsPrivileged([APP_SCHEME_PRIVILEGES]);

  registerDeepLinkProtocolClient({
    argv: process.argv,
    execPath: process.execPath,
    isPackaged: app.isPackaged,
    log: (message) => gatewayLog.info("deep-link", message),
    platform: process.platform,
    setAsDefaultProtocolClient: (scheme, path, args) =>
      app.setAsDefaultProtocolClient(scheme, path, args),
  });

  reportInitialDeepLink({
    argv: process.argv,
    logAccepted: (message) => gatewayLog.info("deep-link", message),
    logRefused: (message) => gatewayLog.warn("deep-link", message),
  });

  try {
    const desktopApplication = new DesktopApplication(
      golden ? { golden } : undefined
    );

    app.on("ready", () => {
      nativeTheme.themeSource = "system";
      startMainContentTracing();
      installAppContentSecurityPolicy(session.defaultSession);
      const harnessResultRetentionSweep = startHarnessResultRetentionSweep();
      app.on("will-quit", () => harnessResultRetentionSweep.stop());
      void desktopApplication.boot().catch((error) => {
        const message =
          error instanceof Error ? error.message : "unknown startup error";
        gatewayLog.error("startup", `desktop boot failed: ${message}`);
        notifyFatalExit();
        showStartupCrashDialog(
          "Closedloop failed to start",
          message,
          sharedDialogDeps
        );
        app.exit(1);
      });
    });

    app.on("activate", () => {
      void handleActivateEvent({
        handleActivate: () => desktopApplication.handleActivate(),
        log: (message) => gatewayLog.warn("activate", message),
      });
    });

    const deepLinkListeners = createDeepLinkListeners({
      activate: () => desktopApplication.handleActivate(),
      isReady: () => app.isReady(),
      logDeepLink: (message) => gatewayLog.warn("deep-link", message),
      logDeepLinkInfo: (message) => gatewayLog.info("deep-link", message),
      logSecondInstance: (message) =>
        gatewayLog.warn("second-instance", message),
    });
    app.on("open-url", deepLinkListeners.onOpenUrl);
    app.on("second-instance", deepLinkListeners.onSecondInstance);

    app.on(
      "before-quit",
      createBeforeQuitHandler({
        application: desktopApplication,
        exit: withProfilingExit((code) => app.exit(code)),
        logInfo: (message) => gatewayLog.info("shutdown", message),
        logError: (message) => gatewayLog.error("shutdown", message),
      })
    );

    app.on("window-all-closed", () => undefined);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "unknown initialization error";
    gatewayLog.error("startup", `desktop initialization failed: ${message}`);
    notifyFatalExit();
    showStartupCrashDialog(
      "Closedloop failed to initialize",
      message,
      sharedDialogDeps
    );
    app.exit(1);
  }
}

function initializeLoggingForCurrentProfile(): void {
  initializePersistentLogging({
    userDataPath: app.getPath("userData"),
    appDataPath: app.getPath("appData"),
    appName: app.getName(),
  });
}

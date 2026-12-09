import { app } from "electron";
import {
  type BootstrapErrorHandlerDeps,
  CRASH_DIALOG_TITLE,
  formatCrashDialogBody,
  handleBootstrapUncaughtException,
  registerBootstrapErrorHandlers,
} from "./lifecycle/error-handlers.js";
import { showNativeErrorBox } from "./lifecycle/native-error-box.js";
import { processExceptionTelemetryBridge } from "./telemetry/process-exception-telemetry-bridge.js";

function bootstrapCrashDialog(message: string): void {
  try {
    showNativeErrorBox(CRASH_DIALOG_TITLE, formatCrashDialogBody(message));
  } catch {}
}

const bootstrapDeps: BootstrapErrorHandlerDeps = {
  emitException: (error) =>
    processExceptionTelemetryBridge.emitPreInitException(error),
  showDialog: bootstrapCrashDialog,
  exit: (code) => app.exit(code),
};

const bootstrapErrorHandlers = registerBootstrapErrorHandlers(
  process,
  bootstrapDeps
);

try {
  const { run } = await import("./startup.js");
  bootstrapErrorHandlers.dispose();
  run();
} catch (error: unknown) {
  handleBootstrapUncaughtException(error, bootstrapDeps);
}

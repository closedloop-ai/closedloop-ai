import { DesignSystemProvider } from "@closedloop-ai/design-system";
import { StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import "@closedloop-ai/design-system/styles/globals.css";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";
import "./globals.css";
import { RendererReadyPhase } from "../shared/renderer-ready-phase";
import App from "./App";
import { createRendererOtelRuntime } from "./app-otel-runtime";
import { RenderCommitTelemetryProvider } from "./components/sessions/render-commit-telemetry-context";
import { registerMainEntrypointExceptionCapture } from "./main-entrypoint-exception-capture";
import {
  type RendererExceptionReporter,
  RendererExceptionReporterProvider,
} from "./renderer-exception-reporter";
import { RootErrorBoundary } from "./root-error-boundary";
import { DesktopSurfaceAnalyticsProvider } from "./shared/desktop-surface-analytics-adapter";
import { DesktopAppCoreProvider } from "./shared-agent-sessions/desktop-app-core-provider";

if (isDesktopBrowserBridgeHost()) {
  import("./desktop-browser-bridge")
    .then(({ connectDesktopBrowserBridgeHost }) =>
      connectDesktopBrowserBridgeHost(window.desktopApi)
    )
    .catch(() => undefined);
}

const rendererOtelRuntime = createRendererOtelRuntime({
  exportTelemetry: window.desktopApi.exportOtelTelemetry,
});

registerMainEntrypointExceptionCapture(rendererOtelRuntime);

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element not found");
}

rendererOtelRuntime.start().catch(() => undefined);

const reportRendererException: RendererExceptionReporter = (
  error,
  componentStack
) => rendererOtelRuntime.reportException({ error, componentStack });

createRoot(rootElement).render(
  <StrictMode>
    <DesignSystemProvider
      attribute="class"
      defaultTheme="light"
      disableTransitionOnChange
      enableSystem
    >
      <RootErrorBoundary reportException={reportRendererException}>
        <RendererExceptionReporterProvider
          reportException={reportRendererException}
        >
          <DesktopAppCoreProvider>
            <DesktopSurfaceAnalyticsProvider>
              <RenderCommitTelemetryProvider
                reportRenderCommit={(event) =>
                  rendererOtelRuntime.reportRenderCommit(event)
                }
              >
                <App />
                <RendererReadySignal />
              </RenderCommitTelemetryProvider>
            </DesktopSurfaceAnalyticsProvider>
          </DesktopAppCoreProvider>
        </RendererExceptionReporterProvider>
      </RootErrorBoundary>
    </DesignSystemProvider>
  </StrictMode>
);

let rendererReadyNotified = false;

function RendererReadySignal() {
  useLayoutEffect(() => {
    if (rendererReadyNotified) {
      return;
    }

    rendererReadyNotified = true;
    window.desktopApi.notifyRendererReady(RendererReadyPhase.Mounted);
  }, []);

  return null;
}

function isDesktopBrowserBridgeHost(): boolean {
  return (
    import.meta.env.DEV === true &&
    import.meta.env.VITE_DESKTOP_BROWSER_BRIDGE_ENABLED === "1" &&
    globalThis.navigator.userAgent.includes("Electron")
  );
}

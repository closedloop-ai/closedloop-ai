import type { RendererOtelRuntime } from "./app-otel-runtime";

export function registerMainEntrypointExceptionCapture(
  runtime: Pick<RendererOtelRuntime, "reportException">
): void {
  window.addEventListener("error", (event) => {
    runtime.reportException({
      error: event.error ?? event.message,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    runtime.reportException({ error: event.reason });
  });
}

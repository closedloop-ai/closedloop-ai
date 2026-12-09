import { createContext, type ReactNode, useContext } from "react";

export type RendererExceptionReporter = (
  error: Error,
  componentStack?: string
) => void;

export function RendererExceptionReporterProvider({
  children,
  reportException,
}: {
  children: ReactNode;
  reportException: RendererExceptionReporter;
}) {
  return (
    <RendererExceptionReporterContext value={reportException}>
      {children}
    </RendererExceptionReporterContext>
  );
}

export function useRendererExceptionReporter():
  | RendererExceptionReporter
  | undefined {
  return useContext(RendererExceptionReporterContext);
}

const RendererExceptionReporterContext = createContext<
  RendererExceptionReporter | undefined
>(undefined);

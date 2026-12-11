"use client";

import { ApiError } from "@repo/app/shared/api/api-error";
import { PageNotFound } from "@repo/app/shared/components/page-not-found";
import { RouteErrorFallback } from "@repo/app/shared/components/route-error-fallback";
import { Component, type ErrorInfo, type ReactNode } from "react";

export type DocumentDetailExceptionReporter = (
  error: Error,
  componentStack?: string
) => void;

export class DocumentDetailErrorBoundary extends Component<
  DocumentDetailErrorBoundaryProps,
  DocumentDetailErrorBoundaryState
> {
  constructor(props: DocumentDetailErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(
    error: Error
  ): DocumentDetailErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    if (isNotFound(error)) {
      return;
    }
    this.props.reportException?.(error, errorInfo.componentStack ?? undefined);
  }

  componentDidUpdate(prevProps: DocumentDetailErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  handleRetry = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (error === null) {
      return this.props.children;
    }
    if (isNotFound(error)) {
      return <PageNotFound />;
    }
    return <RouteErrorFallback onRetry={this.handleRetry} />;
  }
}

type DocumentDetailErrorBoundaryProps = {
  children: ReactNode;
  reportException?: DocumentDetailExceptionReporter;
  resetKey?: number;
};

type DocumentDetailErrorBoundaryState = {
  error: Error | null;
};

export function documentNotFound(): never {
  throw new ApiError("Not found", 404);
}

function isNotFound(error: Error): boolean {
  return error instanceof ApiError && error.isNotFound();
}

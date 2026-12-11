"use client";

import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { TriangleAlertIcon } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";

export function SettingsPanelLoading() {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className="flex flex-col gap-4"
      data-settings-panel-state="loading"
      role="status"
    >
      <span className="sr-only">Loading settings panel</span>
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-4 w-64" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}

type SettingsPanelErrorBoundaryProps = {
  children: ReactNode;
  reportException?: (error: Error, componentStack?: string) => void;
};

type SettingsPanelErrorBoundaryState = {
  error: Error | null;
};

export class SettingsPanelErrorBoundary extends Component<
  SettingsPanelErrorBoundaryProps,
  SettingsPanelErrorBoundaryState
> {
  constructor(props: SettingsPanelErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(
    error: Error
  ): SettingsPanelErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    this.props.reportException?.(error, errorInfo.componentStack ?? undefined);
  }

  render(): ReactNode {
    if (this.state.error === null) {
      return this.props.children;
    }
    return (
      <div data-settings-panel-state="render-error" role="alert">
        <EmptyState
          description="Nothing was changed. Pick another settings panel, or reload the page to try this one again."
          icon={TriangleAlertIcon}
          title="This panel failed to load"
          titleAs="h2"
        />
      </div>
    );
  }
}

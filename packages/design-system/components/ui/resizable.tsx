"use client";

import { createResizableLayoutStorage } from "@closedloop-ai/design-system/components/ui/resizable-layout-storage";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { GripVerticalIcon } from "lucide-react";
import * as React from "react";
import {
  Group,
  type GroupProps,
  type Layout,
  type LayoutChangedMeta,
  type Orientation,
  Panel,
  type PanelProps,
  Separator,
  type SeparatorProps,
  useDefaultLayout,
} from "react-resizable-panels";

const ResizableOrientationContext =
  React.createContext<Orientation>("horizontal");

type ResizablePanelGroupProps = Omit<GroupProps, "orientation"> & {
  direction?: Orientation;
  autoSaveId?: string;
  panelIds?: readonly string[];
};

function BaseResizablePanelGroup({
  className,
  direction,
  ...props
}: Omit<GroupProps, "orientation"> & { direction: Orientation }) {
  return (
    <ResizableOrientationContext.Provider value={direction}>
      <Group
        className={cn(
          "flex h-full w-full data-[panel-group-direction=vertical]:flex-col",
          className
        )}
        data-panel-group-direction={direction}
        data-slot="resizable-panel-group"
        orientation={direction}
        {...props}
      />
    </ResizableOrientationContext.Provider>
  );
}

function PersistedResizablePanelGroup({
  autoSaveId,
  onLayoutChanged,
  panelIds,
  ...props
}: Omit<GroupProps, "orientation"> & {
  autoSaveId: string;
  direction: Orientation;
  panelIds: readonly string[];
}) {
  const panelIdKey = panelIds.join(",");
  const ids = React.useMemo(() => panelIdKey.split(","), [panelIdKey]);
  const storage = React.useMemo(
    () => createResizableLayoutStorage(autoSaveId, ids),
    [autoSaveId, ids]
  );
  const { defaultLayout, onLayoutChanged: persistLayout } = useDefaultLayout({
    id: autoSaveId,
    panelIds: ids,
    storage,
  });
  const handleLayoutChanged = React.useCallback(
    (layout: Layout, meta: LayoutChangedMeta) => {
      persistLayout(layout, meta);
      onLayoutChanged?.(layout, meta);
    },
    [onLayoutChanged, persistLayout]
  );

  return (
    <BaseResizablePanelGroup
      defaultLayout={defaultLayout}
      onLayoutChanged={handleLayoutChanged}
      {...props}
    />
  );
}

function ResizablePanelGroup({
  autoSaveId,
  direction = "horizontal",
  panelIds,
  ...props
}: ResizablePanelGroupProps) {
  if (autoSaveId && panelIds && panelIds.length > 0) {
    return (
      <PersistedResizablePanelGroup
        autoSaveId={autoSaveId}
        direction={direction}
        panelIds={panelIds}
        {...props}
      />
    );
  }
  return <BaseResizablePanelGroup direction={direction} {...props} />;
}

function asPercentageSize(
  size: number | string | undefined
): number | string | undefined {
  return typeof size === "number" ? `${size}%` : size;
}

function ResizablePanel({
  collapsedSize,
  defaultSize,
  maxSize,
  minSize,
  ...props
}: PanelProps) {
  return (
    <Panel
      collapsedSize={asPercentageSize(collapsedSize)}
      data-slot="resizable-panel"
      defaultSize={asPercentageSize(defaultSize)}
      maxSize={asPercentageSize(maxSize)}
      minSize={asPercentageSize(minSize)}
      {...props}
    />
  );
}

function ResizableHandle({
  withHandle,
  className,
  ...props
}: SeparatorProps & {
  withHandle?: boolean;
}) {
  const direction = React.useContext(ResizableOrientationContext);
  return (
    <Separator
      className={cn(
        "bg-border focus-visible:ring-ring relative flex w-px items-center justify-center after:absolute after:inset-y-0 after:left-1/2 after:w-1 after:-translate-x-1/2 focus-visible:ring-1 focus-visible:ring-offset-1 focus-visible:outline-hidden data-[panel-group-direction=vertical]:h-px data-[panel-group-direction=vertical]:w-full data-[panel-group-direction=vertical]:after:left-0 data-[panel-group-direction=vertical]:after:h-1 data-[panel-group-direction=vertical]:after:w-full data-[panel-group-direction=vertical]:after:translate-x-0 data-[panel-group-direction=vertical]:after:-translate-y-1/2 [&[data-panel-group-direction=vertical]>div]:rotate-90",
        className
      )}
      data-panel-group-direction={direction}
      data-slot="resizable-handle"
      {...props}
    >
      {withHandle ? (
        <div className="bg-border z-10 flex h-4 w-3 items-center justify-center rounded-xs border">
          <GripVerticalIcon className="size-2.5" />
        </div>
      ) : null}
    </Separator>
  );
}

export { ResizablePanelGroup, ResizablePanel, ResizableHandle };

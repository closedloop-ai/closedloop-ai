"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { toast } from "@repo/design-system/components/ui/sonner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import {
  Download,
  Maximize2,
  Minimize2,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useContainerSize,
  useFullscreen,
  useLatestRef,
  useSvgMeasurements,
  useVisibleRegion,
} from "./mermaid-viewer-hooks";
import {
  centerOnSvgPoint,
  computeFitTransform,
  cropSvgToBBox,
  exportPng,
  exportSvg,
  INLINE_HEIGHT,
  MAX_SCALE,
  MIN_SCALE,
  prepareSvg,
  type Transform,
  ZOOM_FACTOR,
  zoomAtPoint,
} from "./mermaid-viewer-utils";

type MermaidViewerProps = {
  svg: string;
  onEdit: () => void;
};

/**
 * Public entry point for the mermaid viewer. Owns the wrapper `<div>` that
 * the Fullscreen API targets and the `isFullscreen` state (kept in sync with
 * `document.fullscreenElement`). All visible behavior lives in `ViewerCore`.
 *
 * @param svg    Raw SVG markup from `mermaid.render(...)`.
 * @param onEdit Invoked when the toolbar's Edit Source button is clicked.
 */
export function MermaidViewer({ svg, onEdit }: Readonly<MermaidViewerProps>) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen(wrapperRef);

  return (
    <div className={isFullscreen ? "bg-background" : ""} ref={wrapperRef}>
      <ViewerCore
        isFullscreen={isFullscreen}
        onEdit={onEdit}
        onToggleFullscreen={toggleFullscreen}
        svg={svg}
      />
    </div>
  );
}

function ViewerCore({
  svg,
  isFullscreen,
  onEdit,
  onToggleFullscreen,
}: Readonly<{
  svg: string;
  isFullscreen?: boolean;
  onEdit?: () => void;
  onToggleFullscreen: () => void;
}>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState<Transform>({
    scale: 1,
    x: 0,
    y: 0,
  });
  const [initialScale, setInitialScale] = useState(1);
  const [cursorGrabbing, setCursorGrabbing] = useState(false);

  const transformRef = useLatestRef(transform);
  const scaleRef = useLatestRef(transform.scale);

  const isPanningRef = useRef(false);
  const panStartRef = useRef({ x: 0, y: 0 });
  const hasInitialFitRef = useRef(false);

  const containerSize = useContainerSize(containerRef);
  const { html: processedSvg, dims: svgDimensions } = useMemo(
    () => prepareSvg(svg),
    [svg]
  );
  const { naturalSize, contentBBox } = useSvgMeasurements(contentRef, scaleRef);
  const visibleRegionTrigger = useMemo(
    () => ({ transform, containerSize, naturalSize }),
    [transform, containerSize, naturalSize]
  );
  const visibleRegion = useVisibleRegion({
    containerRef,
    contentRef,
    trigger: visibleRegionTrigger,
  });

  const minimapSvgString = useMemo(
    () =>
      contentBBox ? cropSvgToBBox(processedSvg, contentBBox) : processedSvg,
    [processedSvg, contentBBox]
  );
  const minimapDataUri = useMemo(
    () =>
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(minimapSvgString)}`,
    [minimapSvgString]
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: isFullscreen triggers re-fit when switching between inline and fullscreen
  useEffect(() => {
    if (!(svgDimensions && containerRef.current)) {
      return;
    }
    requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) {
        return;
      }
      const { clientWidth, clientHeight } = container;
      if (clientWidth <= 0 || clientHeight <= 0) {
        return;
      }
      const fit = computeFitTransform(svgDimensions, clientWidth, clientHeight);
      setInitialScale(fit.scale);
      if (!hasInitialFitRef.current) {
        setTransform(fit);
        hasInitialFitRef.current = true;
      }
    });
  }, [svgDimensions, isFullscreen]);

  const zoomTo = useCallback(
    (newScale: number, cx?: number, cy?: number) => {
      const container = containerRef.current;
      if (!container) {
        return;
      }
      const rect = container.getBoundingClientRect();
      setTransform(
        zoomAtPoint(
          transformRef.current,
          newScale,
          cx ?? rect.width / 2,
          cy ?? rect.height / 2
        )
      );
    },
    [transformRef]
  );

  const zoomIn = useCallback(
    () => zoomTo(transformRef.current.scale * (1 + ZOOM_FACTOR)),
    [transformRef, zoomTo]
  );
  const zoomOut = useCallback(
    () => zoomTo(transformRef.current.scale * (1 - ZOOM_FACTOR)),
    [transformRef, zoomTo]
  );

  const fitToView = useCallback(() => {
    const container = containerRef.current;
    if (!(svgDimensions && container)) {
      return;
    }
    const fit = computeFitTransform(
      svgDimensions,
      container.clientWidth,
      container.clientHeight
    );
    setTransform(fit);
    setInitialScale(fit.scale);
  }, [svgDimensions]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    function onWheel(e: WheelEvent) {
      e.preventDefault();
      e.stopPropagation();
      if (e.ctrlKey) {
        const factor = 1 - e.deltaY * 0.01;
        const rect = container!.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const cur = transformRef.current;
        const newScale = Math.min(
          Math.max(cur.scale * factor, MIN_SCALE),
          MAX_SCALE
        );
        setTransform(zoomAtPoint(cur, newScale, cx, cy));
        return;
      }
      setTransform((prev) => ({
        ...prev,
        x: prev.x - e.deltaX,
        y: prev.y - e.deltaY,
      }));
    }
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, [transformRef]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) {
        return;
      }
      e.preventDefault();
      isPanningRef.current = true;
      setCursorGrabbing(true);
      panStartRef.current = {
        x: e.clientX - transformRef.current.x,
        y: e.clientY - transformRef.current.y,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [transformRef]
  );

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (!isPanningRef.current) {
      return;
    }
    setTransform((prev) => ({
      ...prev,
      x: e.clientX - panStartRef.current.x,
      y: e.clientY - panStartRef.current.y,
    }));
  }, []);

  const handlePointerUp = useCallback(() => {
    isPanningRef.current = false;
    setCursorGrabbing(false);
  }, []);

  const handleDoubleClick = useCallback(() => fitToView(), [fitToView]);

  const handleMinimapNavigate = useCallback(
    (svgX: number, svgY: number) => {
      const container = containerRef.current;
      if (!container) {
        return;
      }
      setTransform(
        centerOnSvgPoint(
          transformRef.current,
          svgX,
          svgY,
          container.clientWidth,
          container.clientHeight
        )
      );
    },
    [transformRef]
  );

  const handleExportSvg = useCallback(() => {
    exportSvg(processedSvg, "mermaid-diagram.svg");
  }, [processedSvg]);

  const handleExportPng = useCallback(async () => {
    if (!svgDimensions) {
      return;
    }
    try {
      await exportPng(
        processedSvg,
        svgDimensions.width,
        svgDimensions.height,
        "mermaid-diagram.png"
      );
    } catch {
      toast.error("Couldn't export the diagram as a PNG.");
    }
  }, [processedSvg, svgDimensions]);

  const showMinimap = svgDimensions && transform.scale > initialScale * 1.2;
  const containerHeight = isFullscreen ? "100%" : `${INLINE_HEIGHT}px`;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: pan/zoom canvas requires pointer event handlers
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: pan/zoom canvas
    <div
      className={`relative select-none overflow-hidden ${cursorGrabbing ? "cursor-grabbing" : "cursor-grab"} ${isFullscreen ? "h-full w-full" : ""}`}
      onDoubleClick={handleDoubleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      ref={containerRef}
      style={{ height: containerHeight, touchAction: "none" }}
    >
      <div
        className="absolute top-0 left-0 origin-top-left"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG is DOMPurify-sanitized via prepareSvg before rendering
        dangerouslySetInnerHTML={{ __html: processedSvg }}
        ref={contentRef}
        style={{
          transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
          willChange: "transform",
        }}
      />

      <div
        className="absolute top-3 left-3 z-20 select-none rounded-md bg-muted/50 px-2 py-0.5 font-mono text-[10px] text-muted-foreground backdrop-blur-sm"
        onPointerDown={(e) => e.stopPropagation()}
      >
        mermaid
      </div>

      <ViewerToolbar
        isFullscreen={!!isFullscreen}
        onEdit={onEdit}
        onExportPng={handleExportPng}
        onExportSvg={handleExportSvg}
        onFitToView={fitToView}
        onToggleFullscreen={onToggleFullscreen}
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        scale={transform.scale}
      />

      {svgDimensions && containerSize.width > 0 && visibleRegion && (
        <Minimap
          contentNaturalHeight={
            contentBBox?.height ?? naturalSize?.height ?? svgDimensions.height
          }
          contentNaturalWidth={
            contentBBox?.width ?? naturalSize?.width ?? svgDimensions.width
          }
          onNavigate={handleMinimapNavigate}
          originX={contentBBox?.x ?? 0}
          originY={contentBBox?.y ?? 0}
          svgDataUri={minimapDataUri}
          visible={!!showMinimap}
          visibleHeightSvg={visibleRegion.height}
          visibleLeftSvg={visibleRegion.x}
          visibleTopSvg={visibleRegion.y}
          visibleWidthSvg={visibleRegion.width}
        />
      )}
    </div>
  );
}

function ToolbarButton({
  label,
  onClick,
  children,
}: Readonly<{
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={label}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          onClick={onClick}
          type="button"
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <p>{label}</p>
      </TooltipContent>
    </Tooltip>
  );
}

function ViewerToolbar({
  scale,
  isFullscreen,
  onZoomIn,
  onZoomOut,
  onFitToView,
  onToggleFullscreen,
  onEdit,
  onExportSvg,
  onExportPng,
}: Readonly<{
  scale: number;
  isFullscreen: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitToView: () => void;
  onToggleFullscreen: () => void;
  onEdit?: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
}>) {
  const zoomPercent = Math.round(scale * 100);

  return (
    <div
      className="absolute top-3 right-3 z-20 flex items-center gap-0.5 rounded-lg border border-border/40 bg-background/80 px-1.5 py-1 shadow-md backdrop-blur-sm"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <ToolbarButton label="Zoom out" onClick={onZoomOut}>
        <Minus className="size-3.5" />
      </ToolbarButton>

      <span className="min-w-[3rem] select-none text-center font-mono text-[11px] text-muted-foreground">
        {zoomPercent}%
      </span>

      <ToolbarButton label="Zoom in" onClick={onZoomIn}>
        <Plus className="size-3.5" />
      </ToolbarButton>

      <div className="mx-0.5 h-4 w-px bg-border/50" />

      <ToolbarButton label="Fit to view" onClick={onFitToView}>
        <RotateCcw className="size-3.5" />
      </ToolbarButton>

      <ToolbarButton
        label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
        onClick={onToggleFullscreen}
      >
        {isFullscreen ? (
          <Minimize2 className="size-3.5" />
        ) : (
          <Maximize2 className="size-3.5" />
        )}
      </ToolbarButton>

      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <button
                aria-label="Download"
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                type="button"
              >
                <Download className="size-3.5" />
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <p>Download</p>
          </TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={onExportPng}>
            Download as PNG
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onExportSvg}>
            Download as SVG
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {onEdit && (
        <>
          <div className="mx-0.5 h-4 w-px bg-border/50" />
          <ToolbarButton label="Edit source" onClick={onEdit}>
            <Pencil className="size-3.5" />
          </ToolbarButton>
        </>
      )}
    </div>
  );
}

const MINIMAP_MAX_WIDTH = 300;
const MINIMAP_MAX_HEIGHT = 200;

function Minimap({
  svgDataUri,
  contentNaturalWidth,
  contentNaturalHeight,
  originX,
  originY,
  visibleLeftSvg,
  visibleTopSvg,
  visibleWidthSvg,
  visibleHeightSvg,
  visible,
  onNavigate,
}: Readonly<{
  svgDataUri: string;
  contentNaturalWidth: number;
  contentNaturalHeight: number;
  originX: number;
  originY: number;
  visibleLeftSvg: number;
  visibleTopSvg: number;
  visibleWidthSvg: number;
  visibleHeightSvg: number;
  visible: boolean;
  onNavigate: (svgX: number, svgY: number) => void;
}>) {
  const minimapScale = Math.min(
    MINIMAP_MAX_WIDTH / contentNaturalWidth,
    MINIMAP_MAX_HEIGHT / contentNaturalHeight
  );
  const contentW = contentNaturalWidth * minimapScale;
  const contentH = contentNaturalHeight * minimapScale;

  const vpLeft = (visibleLeftSvg - originX) * minimapScale;
  const vpTop = (visibleTopSvg - originY) * minimapScale;
  const vpWidth = visibleWidthSvg * minimapScale;
  const vpHeight = visibleHeightSvg * minimapScale;

  function handleClick(e: React.MouseEvent) {
    if (e.detail === 0) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const svgX = originX + (e.clientX - rect.left) / minimapScale;
    const svgY = originY + (e.clientY - rect.top) / minimapScale;
    onNavigate(svgX, svgY);
  }

  return (
    <button
      aria-label="Navigate diagram via minimap"
      className={`absolute right-3 bottom-3 z-20 cursor-crosshair overflow-hidden rounded-md border-0 bg-background/80 p-0 shadow-md ring-1 ring-border/40 backdrop-blur-sm transition-opacity duration-200 ${visible ? "opacity-100" : "pointer-events-none opacity-0"}`}
      onClick={handleClick}
      style={{ width: contentW, height: contentH }}
      type="button"
    >
      {/* biome-ignore lint/performance/noImgElement: data URI minimap, next/image not applicable */}
      {/* biome-ignore lint/correctness/useImageSize: dimensions set via style for dynamic sizing */}
      <img
        alt=""
        className="block opacity-60"
        draggable={false}
        src={svgDataUri}
        style={{ width: contentW, height: contentH, margin: 0 }}
      />
      <div
        className="absolute rounded-[2px] border-[1.5px] border-primary/60 bg-primary/10"
        style={{
          left: vpLeft,
          top: vpTop,
          width: vpWidth,
          height: vpHeight,
        }}
      />
    </button>
  );
}

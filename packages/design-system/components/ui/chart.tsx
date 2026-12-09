"use client"

import * as React from "react"
import * as RechartsPrimitive from "recharts"

import { cn } from "@closedloop-ai/design-system/lib/utils"

const CHART_MIN_HEIGHT_PX = 160
const CHART_MIN_HEIGHT_CLASS = "min-h-40"
const CHART_INITIAL_WIDTH_PX = 285
const RESPONSIVE_CONTAINER_DIMENSIONS = {
  minHeight: CHART_MIN_HEIGHT_PX,
  minWidth: 0,
  initialDimension: {
    width: CHART_INITIAL_WIDTH_PX,
    height: CHART_MIN_HEIGHT_PX,
  },
} as const

const THEMES = { light: "", dark: ".dark" } as const

export type ChartConfig = {
  [k in string]: {
    label?: React.ReactNode
    icon?: React.ComponentType
    swatchTexture?: React.CSSProperties
  } & (
    | { color?: string; theme?: never }
    | { color?: never; theme: Record<keyof typeof THEMES, string> }
  )
}

type ChartContextProps = {
  config: ChartConfig
  hiddenSeries: ReadonlySet<string>
  toggleSeries: (key: string) => void
  isSeriesHidden: (key: string) => boolean
  resetSeries: () => void
  isolateSeries: (key: string) => void
  hasHiddenSeries: boolean
  registerSeriesKeys: (keys: readonly string[]) => void
}

const ChartContext = React.createContext<ChartContextProps | null>(null)

function useChart() {
  const context = React.useContext(ChartContext)

  if (!context) {
    throw new Error("useChart must be used within a <ChartContainer />")
  }

  return context
}

function ChartContainer({
  id,
  className,
  children,
  config,
  resetKey,
  ...props
}: React.ComponentProps<"div"> & {
  config: ChartConfig
  children: React.ReactElement
  resetKey?: string
}) {
  const uniqueId = React.useId()
  const chartId = `chart-${id || uniqueId.replace(/:/g, "")}`
  const [hiddenSeries, setHiddenSeries] = React.useState<ReadonlySet<string>>(
    () => new Set()
  )
  const previousResetKeyRef = React.useRef(resetKey)
  if (previousResetKeyRef.current !== resetKey) {
    previousResetKeyRef.current = resetKey
    if (hiddenSeries.size > 0) {
      setHiddenSeries(new Set())
    }
  }
  const seriesKeysRef = React.useRef<readonly string[]>([])
  const registerSeriesKeys = React.useCallback((keys: readonly string[]) => {
    seriesKeysRef.current = keys
  }, [])
  const toggleSeries = React.useCallback((key: string) => {
    setHiddenSeries((previous) => {
      const next = new Set(previous)
      if (next.has(key)) {
        next.delete(key)
        return next
      }
      const known = seriesKeysRef.current
      const visibleCount = known.filter((k) => !next.has(k)).length
      if (known.includes(key) && visibleCount <= 1) {
        return previous
      }
      next.add(key)
      return next
    })
  }, [])
  const resetSeries = React.useCallback(() => {
    setHiddenSeries((previous) => (previous.size === 0 ? previous : new Set()))
  }, [])
  const isolateSeries = React.useCallback((key: string) => {
    setHiddenSeries((previous) => {
      const known = seriesKeysRef.current
      const alreadyIsolated =
        previous.size === known.length - 1 && !previous.has(key)
      if (alreadyIsolated || known.length <= 1) {
        return previous.size === 0 ? previous : new Set()
      }
      return new Set(known.filter((k) => k !== key))
    })
  }, [])
  const isSeriesHidden = React.useCallback(
    (key: string) => hiddenSeries.has(key),
    [hiddenSeries]
  )
  const hasHiddenSeries = hiddenSeries.size > 0
  const contextValue = React.useMemo(
    () => ({
      config,
      hiddenSeries,
      toggleSeries,
      isSeriesHidden,
      resetSeries,
      isolateSeries,
      hasHiddenSeries,
      registerSeriesKeys,
    }),
    [
      config,
      hiddenSeries,
      toggleSeries,
      isSeriesHidden,
      resetSeries,
      isolateSeries,
      hasHiddenSeries,
      registerSeriesKeys,
    ]
  )

  return (
    <ChartContext.Provider value={contextValue}>
      <div
        data-slot="chart"
        data-chart={chartId}
        className={cn(
          "[&_.recharts-cartesian-axis-line]:stroke-[var(--chart-axis)] [&_.recharts-cartesian-axis-tick-value]:fill-[var(--chart-axis-label)] [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-border/50 [&_.recharts-curve.recharts-tooltip-cursor]:stroke-border [&_.recharts-polar-grid_[stroke='#ccc']]:stroke-border [&_.recharts-radial-bar-background-sector]:fill-muted [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-muted [&_.recharts-reference-line_[stroke='#ccc']]:stroke-border flex aspect-video justify-center text-xs [&_.recharts-dot[stroke='#fff']]:stroke-transparent [&_.recharts-layer]:outline-hidden [&_.recharts-sector]:outline-hidden [&_.recharts-sector[stroke='#fff']]:stroke-transparent [&_.recharts-surface]:outline-hidden",
          CHART_MIN_HEIGHT_CLASS,
          className
        )}
        {...props}
      >
        <ChartStyle id={chartId} config={config} />
        <RechartsPrimitive.ResponsiveContainer
          {...RESPONSIVE_CONTAINER_DIMENSIONS}
        >
          {children}
        </RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  )
}

const ChartStyle = ({ id, config }: { id: string; config: ChartConfig }) => {
  const colorConfig = Object.entries(config).filter(
    ([, config]) => config.theme || config.color
  )

  if (!colorConfig.length) {
    return null
  }

  return (
    <style
      dangerouslySetInnerHTML={{
        __html: Object.entries(THEMES)
          .map(
            ([theme, prefix]) => `
${prefix} [data-chart=${id}] {
${colorConfig
  .map(([key, itemConfig]) => {
    const color =
      itemConfig.theme?.[theme as keyof typeof itemConfig.theme] ||
      itemConfig.color
    return color ? `  --color-${key}: ${color};` : null
  })
  .join("\n")}
}
`
          )
          .join("\n"),
      }}
    />
  )
}

const ChartTooltip = RechartsPrimitive.Tooltip

function ChartTooltipContent({
  active,
  payload,
  className,
  indicator = "dot",
  hideLabel = false,
  hideIndicator = false,
  label,
  labelFormatter,
  labelClassName,
  formatter,
  valueFormatter,
  color,
  nameKey,
  labelKey,
}: ChartTooltipContentProps) {
  const { config } = useChart()

  const tooltipLabel = React.useMemo(() => {
    if (hideLabel || !payload?.length) {
      return null
    }

    const [item] = payload
    const key = `${labelKey || item?.dataKey || item?.name || "value"}`
    const itemConfig = getPayloadConfigFromPayload(config, item, key)
    const value =
      !labelKey && typeof label === "string"
        ? config[label as keyof typeof config]?.label || label
        : itemConfig?.label

    if (labelFormatter) {
      return (
        <div className={cn("font-medium", labelClassName)}>
          {labelFormatter(value, payload)}
        </div>
      )
    }

    if (!value) {
      return null
    }

    return <div className={cn("font-medium", labelClassName)}>{value}</div>
  }, [
    label,
    labelFormatter,
    payload,
    hideLabel,
    labelClassName,
    config,
    labelKey,
  ])

  if (!active || !payload?.length) {
    return null
  }

  const nestLabel = payload.length === 1 && indicator !== "dot"

  return (
    <div
      className={cn(
        "border-border/50 bg-background grid min-w-[8rem] items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs shadow-xl",
        className
      )}
    >
      {!nestLabel ? tooltipLabel : null}
      <div className="grid gap-1.5">
        {payload
          .map(requireTooltipRow)
          .filter((item) => item.type !== "none")
          .map((item, index) => {
            const key = `${nameKey || item.name || item.dataKey || "value"}`
            const itemConfig = getPayloadConfigFromPayload(config, item, key)
            const payloadFill = item.payload?.fill
            const indicatorColor =
              color ||
              (isPaintServerReference(payloadFill)
                ? itemConfig?.color
                : payloadFill) ||
              item.color

            return (
              <div
                key={
                  item.dataKey === undefined ? undefined : String(item.dataKey)
                }
                className={cn(
                  "[&>svg]:text-muted-foreground flex w-full flex-wrap items-stretch gap-2 [&>svg]:h-2.5 [&>svg]:w-2.5",
                  indicator === "dot" && "items-center"
                )}
              >
                {formatter && item?.value !== undefined && item.name ? (
                  formatter(item.value, item.name, item, index, item.payload)
                ) : (
                  <>
                    {itemConfig?.icon ? (
                      <itemConfig.icon />
                    ) : (
                      !hideIndicator && (
                        <div
                          className={cn(
                            "shrink-0 rounded-[2px] border-(--color-border) bg-(--color-bg)",
                            {
                              "h-2.5 w-2.5":
                                indicator === "dot" && !itemConfig?.swatchTexture,
                              "h-3 w-3":
                                indicator === "dot" &&
                                Boolean(itemConfig?.swatchTexture),
                              "w-1": indicator === "line",
                              "w-0 border-[1.5px] border-dashed bg-transparent":
                                indicator === "dashed",
                              "my-0.5": nestLabel && indicator === "dashed",
                            }
                          )}
                          style={
                            {
                              "--color-bg": indicatorColor,
                              "--color-border": indicatorColor,
                              ...itemConfig?.swatchTexture,
                            } as React.CSSProperties
                          }
                        />
                      )
                    )}
                    <div
                      className={cn(
                        "flex flex-1 justify-between gap-3 leading-none",
                        nestLabel ? "items-end" : "items-center"
                      )}
                    >
                      <div className="grid gap-1.5">
                        {nestLabel ? tooltipLabel : null}
                        <span className="text-muted-foreground">
                          {itemConfig?.label || item.name}
                        </span>
                      </div>
                      {item.value != null && (
                        <span className="text-foreground font-mono font-medium tabular-nums">
                          {valueFormatter
                            ? valueFormatter(Number(item.value))
                            : item.value.toLocaleString()}
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>
            )
          })}
      </div>
    </div>
  )
}

const ChartLegend = RechartsPrimitive.Legend

function ChartLegendContent({
  className,
  hideIcon = false,
  payload,
  verticalAlign = "bottom",
  nameKey,
  seriesKey,
  interactive = true,
}: React.ComponentProps<"div"> & {
    payload?: readonly ChartLegendEntry[]
    verticalAlign?: "top" | "bottom"
    hideIcon?: boolean
    nameKey?: string
    seriesKey?: string
    interactive?: boolean
  }) {
  const {
    config,
    toggleSeries,
    isSeriesHidden,
    isolateSeries,
    resetSeries,
    hasHiddenSeries,
    registerSeriesKeys,
  } = useChart()

  const entries = React.useMemo(
    () => (payload ?? []).filter((item) => item.type !== "none"),
    [payload]
  )
  const seriesKeys = React.useMemo(
    () =>
      interactive
        ? entries.map((item) => resolveSeriesIdentity(item, seriesKey))
        : [],
    [entries, seriesKey, interactive]
  )
  React.useEffect(() => {
    registerSeriesKeys(seriesKeys)
  }, [registerSeriesKeys, seriesKeys])

  if (!payload?.length) {
    return null
  }

  if (!interactive) {
    return (
      <ChartLegendStatic
        className={className}
        config={config}
        entries={entries}
        hideIcon={hideIcon}
        nameKey={nameKey}
        verticalAlign={verticalAlign}
      />
    )
  }

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-center gap-2",
        verticalAlign === "top" ? "pb-3" : "pt-3",
        className
      )}
    >
      {entries.map((item) => {
        const key = `${nameKey || item.dataKey || "value"}`
        const itemConfig = getPayloadConfigFromPayload(config, item, key)
        const identity = resolveSeriesIdentity(item, seriesKey)
        const hidden = isSeriesHidden(identity)
        const label = itemConfig?.label ?? identity

        return (
          <button
            aria-pressed={!hidden}
            className={cn(
              "flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-muted-foreground outline-none transition-colors [&>svg]:h-3 [&>svg]:w-3 [&>svg]:text-muted-foreground",
              "hover:bg-muted focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring"
            )}
            key={item.value}
            onClick={() => toggleSeries(identity)}
            onDoubleClick={() => isolateSeries(identity)}
            type="button"
          >
            {itemConfig?.icon && !hideIcon ? (
              <itemConfig.icon />
            ) : (
              <div
                className={cn(
                  "shrink-0 rounded-[2px]",
                  legendSwatchSizeClass(config),
                  hidden && "bg-transparent ring-1"
                )}
                style={
                  hidden
                    ? { color: item.color }
                    :
                      { backgroundColor: item.color, ...itemConfig?.swatchTexture }
                }
              />
            )}
            <span>{label}</span>
          </button>
        )
      })}
      {hasHiddenSeries ? (
        <button
          className={cn(
            "cursor-pointer rounded-md px-1.5 py-1 font-medium text-muted-foreground outline-none transition-colors",
            "hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring"
          )}
          onClick={resetSeries}
          type="button"
        >
          Show all
        </button>
      ) : null}
    </div>
  )
}

function ChartLegendStatic({
  className,
  entries,
  config,
  hideIcon,
  nameKey,
  verticalAlign,
}: {
  className?: string
  entries: readonly ChartLegendEntry[]
  config: ChartConfig
  hideIcon: boolean
  nameKey: string | undefined
  verticalAlign: "top" | "bottom"
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-center gap-4",
        verticalAlign === "top" ? "pb-3" : "pt-3",
        className
      )}
    >
      {entries.map((item) => {
        const key = `${nameKey || item.dataKey || "value"}`
        const itemConfig = getPayloadConfigFromPayload(config, item, key)
        const label = itemConfig?.label ?? item.value

        return (
          <div
            className="flex items-center gap-1.5 text-muted-foreground [&>svg]:h-3 [&>svg]:w-3 [&>svg]:text-muted-foreground"
            key={item.value}
          >
            {itemConfig?.icon && !hideIcon ? (
              <itemConfig.icon />
            ) : (
              <div
                className={cn(
                  "shrink-0 rounded-[2px]",
                  legendSwatchSizeClass(config)
                )}
                style={{
                  backgroundColor: item.color,
                  ...itemConfig?.swatchTexture,
                }}
              />
            )}
            <span>{label}</span>
          </div>
        )
      })}
    </div>
  )
}

function resolveSeriesIdentity(
  item: ChartLegendEntry,
  seriesKey: string | undefined
): string {
  if (seriesKey && item?.payload && seriesKey in item.payload) {
    return String(item.payload[seriesKey])
  }
  return String(item?.dataKey ?? item?.value ?? "")
}

function getPayloadConfigFromPayload(
  config: ChartConfig,
  payload: unknown,
  key: string
) {
  if (typeof payload !== "object" || payload === null) {
    return undefined
  }

  const payloadPayload =
    "payload" in payload &&
    typeof payload.payload === "object" &&
    payload.payload !== null
      ? payload.payload
      : undefined

  let configLabelKey: string = key

  if (
    key in payload &&
    typeof payload[key as keyof typeof payload] === "string"
  ) {
    configLabelKey = payload[key as keyof typeof payload] as string
  } else if (
    payloadPayload &&
    key in payloadPayload &&
    typeof payloadPayload[key as keyof typeof payloadPayload] === "string"
  ) {
    configLabelKey = payloadPayload[
      key as keyof typeof payloadPayload
    ] as string
  }

  return configLabelKey in config
    ? config[configLabelKey]
    : config[key as keyof typeof config]
}

function resolveTickFormatter(
  valueFormatter: ((value: number) => string) | undefined,
  fallback: (value: number | string) => string
): (value: number | string) => string {
  return (value) =>
    valueFormatter ? valueFormatter(Number(value)) : fallback(value)
}

function useChartLegendState() {
  const { hiddenSeries, isSeriesHidden, toggleSeries } = useChart()
  return { hiddenSeries, isSeriesHidden, toggleSeries }
}

function legendSwatchSizeClass(config: ChartConfig) {
  return Object.values(config).some((entry) => entry.swatchTexture)
    ? "h-3 w-3"
    : "h-2 w-2"
}

const PAINT_SERVER_REFERENCE_PATTERN = /^\s*url\(/i

function isPaintServerReference(fill: unknown): boolean {
  return (
    typeof fill === "string" && PAINT_SERVER_REFERENCE_PATTERN.test(fill)
  )
}

type ChartTooltipValue = number | string | ReadonlyArray<number | string>
type ChartTooltipName = number | string

type ChartTooltipRow = {
  type?: string
  name?: ChartTooltipName
  dataKey?: RechartsPrimitive.DataKey<unknown>
  value?: ChartTooltipValue | null
  color?: string
  payload?: Record<string, unknown>
}

type ChartTooltipContentProps = {
  active?: boolean
  payload?: ReadonlyArray<ChartTooltipRow | null>
  label?: React.ReactNode
  className?: string
  labelClassName?: string
  color?: string
  hideLabel?: boolean
  hideIndicator?: boolean
  indicator?: "line" | "dot" | "dashed"
  nameKey?: string
  labelKey?: string
  labelFormatter?: (
    label: React.ReactNode,
    payload: ReadonlyArray<ChartTooltipRow | null>
  ) => React.ReactNode
  formatter?(
    value: ChartTooltipValue | null,
    name: ChartTooltipName,
    item: ChartTooltipRow,
    index: number,
    payload: ChartTooltipRow["payload"]
  ): React.ReactNode
  valueFormatter?: (value: number) => string
}

type ChartLegendEntry = {
  type?: RechartsPrimitive.LegendType
  value?: string
  color?: string
  dataKey?: RechartsPrimitive.DataKey<unknown>
  payload?: Record<string, unknown>
}

function requireTooltipRow(
  row: ChartTooltipRow | null
): ChartTooltipRow {
  if (row === null) {
    throw new TypeError("Cannot read properties of null (reading 'type')")
  }
  return row
}

export {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartStyle,
  ChartTooltip,
  ChartTooltipContent,
  resolveTickFormatter,
  useChartLegendState
}

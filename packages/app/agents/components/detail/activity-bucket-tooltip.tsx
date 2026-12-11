import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import {
  getTimelineStackGroupingLabel,
  type TimelineStackGrouping,
  type TimelineStackSegment,
} from "@repo/app/agents/lib/session-timeline-stacks";
import {
  type BucketJumpBlock,
  formatBucketTooltipMoney,
  formatBucketTooltipTotal,
  getBucketCost,
  getBucketJumpHint,
  TIMELINE_SYNTHESIZED_COST_TOOLTIP,
  TIMELINE_SYNTHESIZED_IDLE_TOOLTIP,
} from "./activity-bucket-rendering";
import {
  type TooltipAnchor,
  useViewportTooltipStyle,
  ViewportTooltipPortal,
} from "./viewport-tooltip";

export function ActivityBucketTooltip({
  anchor,
  block,
  bucket,
  costsUnpublished = false,
  costUnmeasured = false,
  grouping,
  segments,
}: Readonly<{
  anchor: TooltipAnchor;
  block: BucketJumpBlock | null;
  bucket: ActivityBucket;
  costsUnpublished?: boolean;
  costUnmeasured?: boolean;
  grouping?: TimelineStackGrouping;
  segments?: readonly TimelineStackSegment[];
}>) {
  const cost = getBucketCost(bucket);
  const { placement, ref, style } = useViewportTooltipStyle(anchor);
  return (
    <ViewportTooltipPortal>
      <div
        className="sd3-tip"
        data-placement={placement}
        ref={ref}
        style={style}
      >
        <div className="sd3-tip-h">
          <b>{bucket.label}</b>
          {cost > 0 && !(costUnmeasured || costsUnpublished) ? (
            <span className="mono">{formatBucketTooltipTotal(cost)}</span>
          ) : null}
        </div>
        {renderBucketTooltipBody({
          bucket,
          cost,
          costsUnpublished,
          costUnmeasured,
          grouping,
          segments,
        })}
        <div className="sd3-tip-meta">
          {`${bucket.total} events | ${bucket.toolStart} tool calls`}
          {getBucketJumpHint(bucket, block)}
        </div>
      </div>
    </ViewportTooltipPortal>
  );
}

function renderBucketTooltipBody({
  bucket,
  cost,
  costsUnpublished,
  costUnmeasured,
  grouping,
  segments,
}: {
  bucket: ActivityBucket;
  cost: number;
  costsUnpublished: boolean;
  costUnmeasured: boolean;
  grouping?: TimelineStackGrouping;
  segments?: readonly TimelineStackSegment[];
}) {
  if (costUnmeasured) {
    return (
      <div className="sd3-tip-idle">
        {cost === 0
          ? TIMELINE_SYNTHESIZED_IDLE_TOOLTIP
          : TIMELINE_SYNTHESIZED_COST_TOOLTIP}
      </div>
    );
  }
  if (costsUnpublished) {
    return renderWithheldTooltipBody({ bucket, cost, grouping, segments });
  }
  if (cost === 0) {
    return (
      <div className="sd3-tip-idle">
        Agent asleep | scheduled wake-up | no tokens billed
      </div>
    );
  }
  if (grouping && segments) {
    return renderGroupedTooltipBody({
      cost,
      grouping,
      publishCosts: true,
      segments,
    });
  }
  return renderUngroupedTooltipBody({ bucket, cost, publishCosts: true });
}

function renderGroupedTooltipBody({
  cost,
  grouping,
  publishCosts,
  segments,
}: {
  cost: number;
  grouping: TimelineStackGrouping;
  publishCosts: boolean;
  segments: readonly TimelineStackSegment[];
}) {
  return (
    <table className="sd3-tip-tbl">
      <thead>
        <tr>
          <th>{getTimelineStackGroupingLabel(grouping).toLowerCase()}</th>
          {publishCosts ? <th>cost</th> : null}
        </tr>
      </thead>
      <tbody>
        {segments.map((segment) => (
          <tr key={segment.key}>
            <td className="mono">
              <i style={{ background: segment.colorVar }} />
              {segment.label}
            </td>
            {publishCosts ? (
              <td>{formatBucketTooltipMoney(segment.value, cost)}</td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function renderWithheldTooltipBody({
  bucket,
  cost,
  grouping,
  segments,
}: {
  bucket: ActivityBucket;
  cost: number;
  grouping?: TimelineStackGrouping;
  segments?: readonly TimelineStackSegment[];
}) {
  if (grouping && segments) {
    return segments.length > 0
      ? renderGroupedTooltipBody({
          cost,
          grouping,
          publishCosts: false,
          segments,
        })
      : null;
  }
  return cost > 0
    ? renderUngroupedTooltipBody({ bucket, cost, publishCosts: false })
    : null;
}

function renderUngroupedTooltipBody({
  bucket,
  cost,
  publishCosts,
}: {
  bucket: ActivityBucket;
  cost: number;
  publishCosts: boolean;
}) {
  return (
    <table className="sd3-tip-tbl">
      <thead>
        <tr>
          <th>model</th>
          <th>
            <i className="cb-cache" />
            cache
          </th>
          <th>
            <i className="cb-out" />
            out
          </th>
          <th>
            <i className="cb-in" />
            in
          </th>
        </tr>
      </thead>
      <tbody>
        {Object.entries(bucket.byModel).map(([model, usage]) => (
          <tr key={model}>
            <td className="mono" colSpan={publishCosts ? undefined : 4}>
              {model}
            </td>
            {publishCosts ? (
              <>
                <td>{formatBucketTooltipMoney(usage.cCache, cost)}</td>
                <td>{formatBucketTooltipMoney(usage.cOut, cost)}</td>
                <td>{formatBucketTooltipMoney(usage.cIn, cost)}</td>
              </>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

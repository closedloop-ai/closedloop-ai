"use client";

import * as React from "react";
import { resolveCompletionDisplay } from "../../lib/completion-percentage";
import {
  PROGRESS_RING_COLOR,
  StatusAppearanceIcon,
  StatusDash,
  StatusRing,
} from "./status-icon-primitives";

type StatusPercentageIconBaseProps = Omit<
  React.SVGAttributes<SVGSVGElement>,
  "aria-label"
> & {
  size?: 16 | 20;
};

type StatusPercentageIconProps =
  | (StatusPercentageIconBaseProps & {
      value: number;
      thinking?: boolean;
      label?: string;
    })
  | (StatusPercentageIconBaseProps & {
      value: null;
      thinking?: never;
      label: string;
    });

function StatusPercentageIcon(props: StatusPercentageIconProps) {
  if (props.value === null) {
    const { value: _value, size = 16, className, label, ...rest } = props;
    return (
      <StatusDash
        className={className}
        data-slot="status-percentage-icon"
        label={label}
        size={size}
        {...rest}
      />
    );
  }

  const {
    value,
    size = 16,
    className,
    label,
    thinking = false,
    ...rest
  } = props;
  const { clamped, isComplete, percentage } = resolveCompletionDisplay(value);
  const resolvedLabel = label ?? `${percentage}% complete`;

  if (isComplete) {
    return (
      <StatusAppearanceIcon
        appearance="success-check"
        className={className}
        data-slot="status-percentage-icon"
        label={resolvedLabel}
        size={size}
        {...rest}
      />
    );
  }

  return (
    <StatusRing
      className={className}
      color={PROGRESS_RING_COLOR}
      data-slot="status-percentage-icon"
      label={resolvedLabel}
      percentage={clamped}
      size={size}
      thinking={thinking}
      {...rest}
    />
  );
}

export { StatusPercentageIcon };
export type { StatusPercentageIconProps };

import {
  cloneElement,
  type HTMLAttributes,
  isValidElement,
  type ReactNode,
} from "react";

type MockTooltipOptions = {
  textTrigger?: "button" | "span";
};

function buildTooltipModule({
  textTrigger = "button",
}: MockTooltipOptions = {}) {
  return {
    Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
    TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
    TooltipTrigger: ({
      children,
      asChild: _asChild,
      ...props
    }: {
      children: ReactNode;
      asChild?: boolean;
    } & HTMLAttributes<HTMLElement>) => {
      const triggerProps = { ...props, "data-slot": "tooltip-trigger" };
      if (isValidElement(children)) {
        return cloneElement(children, triggerProps);
      }
      if (textTrigger === "button") {
        return (
          <button {...(triggerProps as Record<string, unknown>)} type="button">
            {children}
          </button>
        );
      }
      return <span {...triggerProps}>{children}</span>;
    },
    TooltipContent: ({
      children,
      "aria-label": ariaLabel,
    }: {
      children: ReactNode;
      "aria-label"?: string;
    }) => (
      <div aria-label={ariaLabel} data-testid="tooltip-content" role="tooltip">
        {children}
      </div>
    ),
  };
}

export const tooltipMockModule = buildTooltipModule();

export function mockTooltipModule(options: MockTooltipOptions = {}) {
  return buildTooltipModule(options);
}

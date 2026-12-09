import { createElement } from "react";
import type { API_HashEntry } from "storybook/internal/types";
import { addons } from "storybook/manager-api";

const LIFECYCLE_LABELS: Readonly<Record<string, string>> = {
  experimental: "Experimental",
  preview: "Preview",
  stable: "Stable",
  deprecated: "Deprecated",
};

const UNVERSIONED_ROOT_ID = "start-here";

const BADGE_STYLE = {
  border: "1px solid currentColor",
  borderRadius: 4,
  flexShrink: 0,
  fontSize: 10,
  fontWeight: 500,
  lineHeight: "14px",
  marginLeft: "auto",
  padding: "0 4px",
  textTransform: "none",
} as const;

const STAGE_BADGE_STYLES: Readonly<
  Record<string, { color: string; backgroundColor?: string; opacity?: number }>
> = {
  stable: { color: "#16a34a", backgroundColor: "rgba(22, 163, 74, 0.12)" },
  preview: { color: "#0284c7", backgroundColor: "rgba(2, 132, 199, 0.12)" },
  experimental: {
    color: "#ea580c",
    backgroundColor: "rgba(234, 88, 12, 0.12)",
  },
  deprecated: { color: "currentColor", opacity: 0.6 },
};

const LABEL_STYLE = {
  alignItems: "center",
  display: "flex",
  gap: 6,
  width: "100%",
} as const;

const NAME_STYLE = {
  overflow: "hidden",
  textOverflow: "ellipsis",
} as const;

addons.setConfig({
  sidebar: {
    renderLabel: (item: API_HashEntry) => {
      const stage = item.tags?.find((tag) => tag in LIFECYCLE_LABELS);
      if (
        stage === undefined ||
        item.id === UNVERSIONED_ROOT_ID ||
        item.id.startsWith(`${UNVERSIONED_ROOT_ID}-`)
      ) {
        return item.name;
      }
      return createElement(
        "span",
        { style: LABEL_STYLE },
        createElement("span", { style: NAME_STYLE }, item.name),
        createElement(
          "span",
          { style: { ...BADGE_STYLE, ...STAGE_BADGE_STYLES[stage] } },
          LIFECYCLE_LABELS[stage]
        )
      );
    },
  },
});

import { enumField } from "../remembered-view/field-kinds";
import { defineRememberedView } from "../remembered-view/remembered-view-declaration";
import {
  DATE_RANGES,
  type DateRange,
  DEFAULT_DATE_RANGE,
} from "./format-utils";

export const SHARED_WINDOW_REMEMBERED_VIEW = defineRememberedView({
  fields: {
    dateRange: enumField<DateRange>(DATE_RANGES, {
      default: DEFAULT_DATE_RANGE,
      legacy: { envelope: false, suffix: "" },
    }),
  },
  id: "shared-window",
  keyPrefix: "shared:date-range:",
});

export const SCOPED_SHARED_WINDOW_SURFACES: ReadonlySet<string> = new Set([
  "desktop",
]);

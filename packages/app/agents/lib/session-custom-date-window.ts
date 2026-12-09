import { SESSION_DATE_RANGE_PARAM } from "./session-date-range-param";

export const SESSION_DATE_FROM_PARAM = "from";

export const SESSION_DATE_TO_PARAM = "to";

export const SESSION_URL_OWNED_WINDOW_PARAMS = [
  SESSION_DATE_RANGE_PARAM,
  SESSION_DATE_FROM_PARAM,
  SESSION_DATE_TO_PARAM,
] as const;

import type { z } from "zod";
import type {
  SharedAgentSessionsListRequest,
  SharedAgentSessionsQuery,
} from "../src/shared/shared-agent-sessions-contract.js";

type SharedAgentSessionsQueryShape = Record<
  keyof SharedAgentSessionsQuery,
  z.ZodTypeAny
>;
type SharedAgentSessionsListRequestShape = Record<
  keyof SharedAgentSessionsListRequest,
  z.ZodTypeAny
>;

declare const anySchema: z.ZodTypeAny;

// @ts-expect-error - omits every SharedAgentSessionsQuery field except `search`
export const incompleteQueryShape: SharedAgentSessionsQueryShape = {
  search: anySchema,
};

declare const queryShape: SharedAgentSessionsQueryShape;

// @ts-expect-error - omits the optional `ids`
export const listRequestMissingIds: SharedAgentSessionsListRequestShape =
  queryShape;

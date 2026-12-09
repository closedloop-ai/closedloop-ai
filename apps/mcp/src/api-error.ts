import type { JsonObject } from "@repo/api/src/types/common.js";

export type McpApiErrorOptions = {
  code?: string;
  details?: JsonObject;
  status?: number;
  timestamp?: string;
};

export class McpApiError extends Error {
  readonly code?: string;
  readonly details?: JsonObject;
  readonly status?: number;
  readonly timestamp?: string;

  constructor(message: string, options: McpApiErrorOptions = {}) {
    super(message);
    this.name = "McpApiError";
    this.code = options.code;
    this.details = options.details;
    this.status = options.status;
    this.timestamp = options.timestamp;
  }
}

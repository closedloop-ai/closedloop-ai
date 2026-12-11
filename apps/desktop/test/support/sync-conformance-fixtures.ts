import type { Cell } from "../helpers/sync-classification-standard.js";

export const TOKEN = "session-token";
export const ORIGIN = "https://api.example.test";
export const TARGET = "target-1";
export const SESSION_ID = "session-1";
export const FUTURE_ERROR_CODE = "quota_exhausted_v3";

export function failureResponse(cell: Cell): Response {
  const body = cell.code
    ? JSON.stringify({ success: false, error: "rejected", code: cell.code })
    : null;
  return new Response(body, {
    status: cell.status,
    headers: { "Content-Type": "application/json" },
  });
}

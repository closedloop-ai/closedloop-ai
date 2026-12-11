import { Priority as SharedPriority } from "@closedloop-ai/loops-api/common";

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonObject
  | JsonArray;

export type JsonObject = { [key: string]: JsonValue };
export type JsonArray = JsonValue[];

export type ApiResult<T> =
  | { success: true; data: T }
  | {
      success: false;
      error: string;
      code?: string;
      details?: JsonObject;
      timestamp?: string;
    };

export function success<T>(data: T): ApiResult<T> {
  return { success: true, data };
}

export function failure(
  error: string,
  options?: { code?: string; details?: JsonObject; timestamp?: string }
): ApiResult<never> {
  return {
    success: false,
    error,
    ...(options?.code ? { code: options.code } : {}),
    ...(options?.details ? { details: options.details } : {}),
    ...(options?.timestamp ? { timestamp: options.timestamp } : {}),
  };
}

export type ApiConflictBody<F> = {
  success: false;
  error: string;
  data: F;
};

export function conflictBody<F>(error: string, data: F): ApiConflictBody<F> {
  return { success: false, error, data };
}
export const Priority = SharedPriority;
export type Priority = (typeof Priority)[keyof typeof Priority];

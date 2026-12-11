import { type Mock, vi } from "vitest";

export const CLIENT_ID = "test-client-id";
export const CLIENT_SECRET = "test-client-secret";

export const CLIENT_ID_ENV = "GOOGLE_CLIENT_ID";
export const CLIENT_SECRET_ENV = "GOOGLE_CLIENT_SECRET";

export const LEAKED_TOKEN = "b".repeat(60);

export const DIAGNOSTIC_ERROR_CODE = "redirect_uri_mismatch";

export function setCredentialEnv(): void {
  vi.stubEnv(CLIENT_ID_ENV, CLIENT_ID);
  vi.stubEnv(CLIENT_SECRET_ENV, CLIENT_SECRET);
}

export function clearCredentialEnv(): void {
  vi.stubEnv(CLIENT_ID_ENV, undefined);
  vi.stubEnv(CLIENT_SECRET_ENV, undefined);
}

export function okJsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  };
}

export function failureResponse(status: number, text: string) {
  return {
    ok: false,
    status,
    text: () => Promise.resolve(text),
  };
}

export function loadGoogleModule() {
  vi.resetModules();
  return import("../index");
}

export function allLoggedErrorText(logMock: { error: Mock }): string {
  return logMock.error.mock.calls
    .map((call) => JSON.stringify(call))
    .join("\n");
}

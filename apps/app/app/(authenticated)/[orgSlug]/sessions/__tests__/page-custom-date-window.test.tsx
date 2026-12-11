import {
  SESSION_DATE_FROM_PARAM,
  SESSION_DATE_TO_PARAM,
} from "@repo/app/agents/lib/session-custom-date-window";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  lastSessionsTableCallArgs,
  resetSessionsPageTestState,
  setSessionsFacetQuery,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";

describe("sessions page ignores from/to params (FEA-4201)", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
  });

  afterEach(() => {
    localStorage.clear();
    globalThis.history.replaceState({}, "", "/acme/sessions");
  });

  it("reads the preset window whatever ?from= and ?to= say", () => {
    setSessionsFacetQuery(SESSION_DATE_FROM_PARAM, ["2026-01-01"]);
    setSessionsFacetQuery(SESSION_DATE_TO_PARAM, ["2026-01-01"]);

    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    const args = lastSessionsTableCallArgs();
    expect(args?.startDate).not.toBe("2026-01-01T00:00:00.000Z");
    expect(args?.endDate).not.toBe("2026-01-01T23:59:59.999Z");
  });
});

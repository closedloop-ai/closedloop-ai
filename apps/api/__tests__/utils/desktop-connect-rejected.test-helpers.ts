import type { Mock } from "vitest";

export type DesktopConnectRejection = {
  warnCallCount: number;
  event: string | undefined;
  fields: object | undefined;
  fieldKeys: string[];
};

export function readDesktopConnectRejection(
  warn: Mock
): DesktopConnectRejection {
  const [event, fields] = (warn.mock.calls[0] ?? []) as [
    string | undefined,
    object | undefined,
  ];
  return {
    warnCallCount: warn.mock.calls.length,
    event,
    fields,
    fieldKeys: fields ? Object.keys(fields).sort() : [],
  };
}

export function oneDesktopConnectRejection(fields: {
  reason: string;
  stage: string;
  orgId?: string;
  cause?: string;
}): DesktopConnectRejection {
  const reported = { ...fields, occurrences: 1 };
  return {
    warnCallCount: 1,
    event: "desktop_connect_rejected",
    fields: reported,
    fieldKeys: Object.keys(reported).sort(),
  };
}

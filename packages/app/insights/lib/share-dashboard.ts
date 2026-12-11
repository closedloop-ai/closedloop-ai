import { fromBase64Url, toBase64Url } from "@repo/api/src/types/base64url";
import { z } from "zod";
import {
  gridLayoutSchema,
  type SharedDashboard,
  tileSettingsSchema,
} from "./dashboard-schema";

export const SHARE_DASHBOARD_PARAM = "dash";

const sharedDashboardWireSchema = z.object({
  t: z.array(z.string()),
  l: gridLayoutSchema,
  s: z.record(z.string(), tileSettingsSchema).optional(),
});

export function encodeSharedDashboard(snapshot: SharedDashboard): string {
  const payload = {
    t: snapshot.tiles,
    l: snapshot.layout,
    s: snapshot.settings,
  };
  return toBase64Url(JSON.stringify(payload));
}

export function decodeSharedDashboard(
  raw: string | null | undefined
): SharedDashboard | null {
  if (!raw) {
    return null;
  }
  const json = fromBase64Url(raw);
  if (json === null) {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = sharedDashboardWireSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  return {
    tiles: parsed.data.t,
    layout: parsed.data.l,
    settings: parsed.data.s ?? {},
  };
}

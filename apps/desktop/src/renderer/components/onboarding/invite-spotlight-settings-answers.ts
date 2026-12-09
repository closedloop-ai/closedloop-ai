import { z } from "zod";

export async function readSettingsInviteSpotlightAnswers(): Promise<
  readonly string[]
> {
  const read = window.desktopApi?.getSettings;
  if (typeof read !== "function") {
    return [];
  }
  try {
    const parsed = answeredSettingsSchema.safeParse(await read());
    return parsed.success
      ? (parsed.data.inviteSpotlightAnsweredOrganizationIds ?? [])
      : [];
  } catch {
    return [];
  }
}

const answeredSettingsSchema = z.object({
  inviteSpotlightAnsweredOrganizationIds: z.array(z.string()).optional(),
});

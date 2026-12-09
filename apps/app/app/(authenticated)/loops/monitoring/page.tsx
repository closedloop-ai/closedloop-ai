import { orgSlugSchema } from "@repo/api/src/types/reserved-slugs";
import { auth } from "@repo/auth/server";
import { redirect } from "next/navigation";

export default async function LegacyMonitoringRedirect() {
  const { orgSlug } = await auth();
  if (orgSlug && orgSlugSchema.safeParse(orgSlug).success) {
    redirect(`/${orgSlug}/sessions`);
  }
  redirect("/");
}

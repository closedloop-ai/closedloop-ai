import { isPathSafeSlug } from "@repo/api/src/types/reserved-slugs";
import { notFound, redirect } from "next/navigation";

export default async function MonitoringSessionDetailRedirect({
  params,
}: {
  params: Promise<{ orgSlug: string; id: string }>;
}) {
  const { orgSlug, id } = await params;
  if (!(isPathSafeSlug(orgSlug) && isPathSafeSlug(id))) {
    notFound();
  }
  redirect(`/${orgSlug}/sessions/${id}`);
}

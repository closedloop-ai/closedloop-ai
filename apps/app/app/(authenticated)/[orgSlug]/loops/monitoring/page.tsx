import { isPathSafeSlug } from "@repo/api/src/types/reserved-slugs";
import { buildSearchParams } from "@repo/app/shared/lib/format-utils";
import { notFound, redirect } from "next/navigation";

export default async function MonitoringRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  if (!isPathSafeSlug(orgSlug)) {
    notFound();
  }
  const serialized = buildSearchParams(await searchParams).toString();
  redirect(`/${orgSlug}/sessions${serialized ? `?${serialized}` : ""}`);
}

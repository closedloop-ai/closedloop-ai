import { orgSlugSchema } from "@repo/api/src/types/reserved-slugs";
import { auth } from "@repo/auth/server";
import { redirect } from "next/navigation";

export default async function LegacySessionDetailRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, resolvedSearchParams, { orgSlug }] = await Promise.all([
    params,
    searchParams,
    auth(),
  ]);
  const query = buildQueryString(resolvedSearchParams);
  if (orgSlug && orgSlugSchema.safeParse(orgSlug).success) {
    redirect(`/${orgSlug}/sessions/${id}${query}`);
  }
  redirect(`/sessions/${id}${query}`);
}

function buildQueryString(
  searchParams: Record<string, string | string[] | undefined>
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        params.append(key, entry);
      }
    } else if (value !== undefined) {
      params.append(key, value);
    }
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

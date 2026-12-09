import { isPathSafeSlug } from "@repo/api/src/types/reserved-slugs";
import { notFound, redirect } from "next/navigation";

export default async function LoopsListRedirect({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  if (!isPathSafeSlug(orgSlug)) {
    notFound();
  }
  redirect(`/${orgSlug}/sessions`);
}

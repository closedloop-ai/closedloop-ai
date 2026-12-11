import { WEB_CANONICAL_LANDING_HREF } from "@repo/app/shared/lib/primary-nav-destinations";
import { auth } from "@repo/auth/server";
import { redirect } from "next/navigation";

export default async function RootPage() {
  const { redirectToSignUp, userId } = await auth();
  if (!userId) {
    return redirectToSignUp({ returnBackUrl: WEB_CANONICAL_LANDING_HREF });
  }

  redirect(WEB_CANONICAL_LANDING_HREF);
}

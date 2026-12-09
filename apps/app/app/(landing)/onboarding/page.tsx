import { WEB_CANONICAL_LANDING_HREF } from "@repo/app/shared/lib/primary-nav-destinations";
import { redirect } from "next/navigation";

export default function OnboardingPage() {
  redirect(WEB_CANONICAL_LANDING_HREF);
}

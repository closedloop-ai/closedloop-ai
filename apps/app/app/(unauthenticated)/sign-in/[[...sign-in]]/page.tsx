import { createMetadata } from "@repo/seo/metadata";
import { resolveDesktopBootstrapBrowserRun } from "@/lib/desktop-bootstrap-run";
import { createAuthPageMetadataGenerator } from "@/lib/og-metadata";
import { SignInPageContent } from "../sign-in-page-content";

const DEFAULT_METADATA = createMetadata({
  title: "Welcome back",
  description: "Enter your details to sign in.",
});

export const generateMetadata =
  createAuthPageMetadataGenerator(DEFAULT_METADATA);

const SignInPage = async () => {
  const browserRun = await resolveDesktopBootstrapBrowserRun();

  return <SignInPageContent browserRun={browserRun} />;
};

export default SignInPage;

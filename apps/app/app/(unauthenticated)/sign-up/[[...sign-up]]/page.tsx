import { createMetadata } from "@repo/seo/metadata";
import { resolveDesktopBootstrapBrowserRun } from "@/lib/desktop-bootstrap-run";
import { createAuthPageMetadataGenerator } from "@/lib/og-metadata";
import { SignUpPageContent } from "../sign-up-page-content";

const DEFAULT_METADATA = createMetadata({
  title: "Create an account",
  description: "Enter your details to get started.",
});

export const generateMetadata =
  createAuthPageMetadataGenerator(DEFAULT_METADATA);

const SignUpPage = async () => {
  const browserRun = await resolveDesktopBootstrapBrowserRun();

  return <SignUpPageContent browserRun={browserRun} />;
};

export default SignUpPage;

import { DesktopSignInProvider } from "@repo/api/src/types/desktop-authorize-url";
import {
  GitHubMark,
  GoogleGlyph,
} from "@repo/design-system/components/ui/brand-icons";
import type { ComponentType, SVGProps } from "react";

type SignInProviderMark = ComponentType<SVGProps<SVGSVGElement>>;

export const SIGN_IN_PROVIDER_MARK = {
  [DesktopSignInProvider.GitHub]: GitHubMark,
  [DesktopSignInProvider.Google]: GoogleGlyph,
} as const satisfies Record<DesktopSignInProvider, SignInProviderMark>;

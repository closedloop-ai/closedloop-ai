export const DESKTOP_WELCOME_CTA_LABEL = "Start Analyzing My Sessions";

export const WEB_WELCOME_CTA_LABEL = "Get Started";

export const WELCOME_WHAT_WE_DO_LABEL = "What we do:";

export const WELCOME_PRIVACY_LABEL = "Privacy:";

export const WELCOME_PRIVACY_POLICY_LINK_LABEL = "Full Privacy Policy";

export function welcomeWhatWeDoCopy(sources: string): string {
  return `Closedloop analyzes your ${sources} sessions to show how agents are helping you build. Create a team account to share the agents, skills, and commands that work for you and learn from your teammates.`;
}

export function welcomePrivacyCopy(sources: string): string {
  return `Only your ${sources} sessions are analyzed. Closedloop can not see or analyze Chat conversations from ChatGPT or Claude. Your session logs and private data never leave your machine unless you choose to share them.`;
}

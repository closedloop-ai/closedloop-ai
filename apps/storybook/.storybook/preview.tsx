import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { Toaster } from "@repo/design-system/components/ui/sonner";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { ThemeProvider } from "@repo/design-system/providers/theme";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { withThemeByClassName } from "@storybook/addon-themes";
import type { Preview } from "@storybook/react";
import { MINIMAL_VIEWPORTS } from "storybook/viewport";

import "@repo/design-system/styles/storybook.css";
import "@repo/design-system/styles/storybook-docs-dark.css";
import "../../../packages/app/styles.css";

const memoryNavigation = createMemoryNavigation();

type AppCoreStoryParameters = Pick<
  Parameters<typeof AppCoreStoryProviders>[0],
  "queryData" | "apiRoutes" | "enabledFlags"
>;

type ThemeStoryParameters = { themeInteractive?: boolean };

type AppCoreFromArgsStoryParameters = {
  appCoreFromArgs?: (args: Record<string, unknown>) => AppCoreStoryParameters;
};

const preview: Preview = {
  parameters: {
    viewport: {
      options: {
        ...MINIMAL_VIEWPORTS,
        "1512-900": {
          name: "1512-900",
          styles: { width: "1512px", height: "900px" },
        },
        "360-720": {
          name: "360-720",
          styles: { width: "360px", height: "720px" },
        },
      },
    },
    options: {
      storySort: {
        order: [
          "Start Here",
          ["Introduction", "Catalog", "Version History"],
          "Foundations",
          ["Colors", "Typography", "Spacing", "Radius & Elevation", "Motion"],
          "Primitives",
          [
            "Actions",
            "Inputs",
            "Data Display",
            ["Tables"],
            "Charts",
            "Content",
            "Layout",
            "Navigation",
            "Overlays",
            "Feedback & Status",
          ],
          "Composites",
          [
            "Overview",
            "Shared",
            [
              "Artifact List",
              "Navigation",
              "Artifact Detail",
              "Activity",
              "Data Sync",
              "Data Controls",
              "Prototype Tools",
            ],
            "Dashboard",
            "Inbox",
            ["Inbox", "Round 1 Design"],
            "Artifacts",
            [
              "Documents",
              ["Documents List", "Document Detail"],
              "Issues",
              ["Issues List", "Issue Detail"],
              "Sessions",
              ["Sessions List", "Session Detail"],
              "Branches",
              ["Branches List", "Branch Detail"],
            ],
            "Your Teams",
            ["Projects List", "Project Detail", "Archived Projects"],
            "Labs",
            [
              "Search",
              "Inbox",
              "My Tasks",
              "My Artifacts",
              "Agents",
              ["Agents List", "Agent Detail"],
            ],
            "Workspace Menu",
            [
              "Settings",
              [
                "Profile",
                "Connected Devices",
                "Plugins",
                "General",
                "Members",
                "Custom Fields",
                "Tags",
                "API Keys",
                "Desktop App",
                "Other Labs Settings",
                "Desktop Authorize",
                "Desktop Connect",
              ],
              "Diagnostics",
            ],
            "Other Pages",
            [
              "Insights",
              "Lost work",
              "TokenOps waste",
              "PRDs",
              ["PRDs List", "PRD Detail"],
              "Implementation Plans",
              ["Plans List", "Plan Detail"],
              "Users",
              ["User Profile"],
              "Help",
            ],
            "Not In The Live App",
            "Desktop Only",
            ["Plans"],
            "Sign In",
            [
              "Sign In",
              "Sign Up",
              "SSO Callback",
              "GitHub Connect",
              "GitHub Link",
            ],
            "Onboarding",
            "System States",
            [
              "Page Not Found",
              "Route Error",
              "Page Unavailable",
              "Workspace Access Failed",
              "API Unreachable",
            ],
          ],
          "Patterns",
          [
            "Overview",
            "Shared",
            [
              "Artifact List",
              "Navigation",
              "Artifact Detail",
              "Activity",
              "Data Sync",
              "Data Controls",
              "Prototype Tools",
            ],
            "Dashboard",
            "Inbox",
            ["Inbox", "Round 1 Design"],
            "Artifacts",
            [
              "Documents",
              ["Documents List", "Document Detail"],
              "Issues",
              ["Issues List", "Issue Detail"],
              "Sessions",
              ["Sessions List", "Session Detail"],
              "Branches",
              ["Branches List", "Branch Detail"],
            ],
            "Your Teams",
            ["Projects List", "Project Detail", "Archived Projects"],
            "Labs",
            [
              "Search",
              "Inbox",
              "My Tasks",
              "My Artifacts",
              "Agents",
              ["Agents List", "Agent Detail"],
            ],
            "Workspace Menu",
            [
              "Settings",
              [
                "Profile",
                "Connected Devices",
                "Plugins",
                "General",
                "Members",
                "Custom Fields",
                "Tags",
                "API Keys",
                "Desktop App",
                "Other Labs Settings",
                "Desktop Authorize",
                "Desktop Connect",
              ],
              "Diagnostics",
            ],
            "Other Pages",
            [
              "Insights",
              "Lost work",
              "TokenOps waste",
              "PRDs",
              ["PRDs List", "PRD Detail"],
              "Implementation Plans",
              ["Plans List", "Plan Detail"],
              "Users",
              ["User Profile"],
              "Help",
            ],
            "Not In The Live App",
            "Desktop Only",
            ["Plans"],
            "Sign In",
            [
              "Sign In",
              "Sign Up",
              "SSO Callback",
              "GitHub Connect",
              "GitHub Link",
            ],
            "Onboarding",
            "System States",
            [
              "Page Not Found",
              "Route Error",
              "Page Unavailable",
              "Workspace Access Failed",
              "API Unreachable",
            ],
          ],
          "Surfaces",
          [
            "Overview",
            "Dashboard",
            "Inbox",
            ["Inbox", "Round 1 Design"],
            "Artifacts",
            [
              "Documents",
              ["Documents List", "Document Detail"],
              "Issues",
              ["Issues List", "Issue Detail"],
              "Sessions",
              ["Sessions List", "Session Detail"],
              "Branches",
              ["Branches List", "Branch Detail"],
            ],
            "Your Teams",
            ["Projects List", "Project Detail", "Archived Projects"],
            "Labs",
            [
              "Search",
              "Inbox",
              "My Tasks",
              "My Artifacts",
              "Agents",
              ["Agents List", "Agent Detail"],
            ],
            "Workspace Menu",
            [
              "Settings",
              [
                "Profile",
                "Connected Devices",
                "Plugins",
                "General",
                "Members",
                "Custom Fields",
                "Tags",
                "API Keys",
                "Desktop App",
                "Other Labs Settings",
                "Desktop Authorize",
                "Desktop Connect",
              ],
              "Diagnostics",
            ],
            "Other Pages",
            [
              "Insights",
              "Lost work",
              "TokenOps waste",
              "PRDs",
              ["PRDs List", "PRD Detail"],
              "Implementation Plans",
              ["Plans List", "Plan Detail"],
              "Users",
              ["User Profile"],
              "Help",
            ],
            "Not In The Live App",
            "Desktop Only",
            ["Plans"],
            "Sign In",
            [
              "Sign In",
              "Sign Up",
              "SSO Callback",
              "GitHub Connect",
              "GitHub Link",
            ],
            "Onboarding",
            "System States",
            [
              "Page Not Found",
              "Route Error",
              "Page Unavailable",
              "Workspace Access Failed",
              "API Unreachable",
            ],
          ],
          "Foundations v1.0",
          ["Colors", "Typography", "Spacing", "Radius & Elevation", "Motion"],
          "Primitives v1.0",
          [
            "Actions",
            "Inputs",
            "Data Display",
            ["Tables"],
            "Charts",
            "Content",
            "Layout",
            "Navigation",
            "Overlays",
            "Feedback & Status",
          ],
          "Composites v1.0",
          [
            "Actions",
            "Inputs",
            "Data Display",
            ["Tables"],
            "Charts",
            "Content",
            "Layout",
            "Navigation",
            "Overlays",
            "Feedback & Status",
            "Agents",
            ["Detail", "Workspace", "General"],
            "App Shell",
            "Branches",
            "Compute",
            "Custom Fields",
            "Desktop Shell",
            "Diagnostics",
            "Documents",
            "Help",
            "Inbox",
            "Insights",
            "My Tasks",
            "Onboarding",
            "Organizations",
            "Projects",
            "Search",
            "Session Limits",
            "Sessions",
            "Settings",
            "Tags",
          ],
          "Surfaces v1.0",
          [
            "Sessions",
            "Branches",
            "Agents",
            "Documents",
            "Projects",
            "PRDs",
            "Implementation Plans",
          ],
        ],
      },
    },
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
    chromatic: {
      modes: {
        light: {
          theme: "light",
          className: "light",
        },
        dark: {
          theme: "dark",
          className: "dark",
        },
      },
    },
  },
  decorators: [
    withThemeByClassName({
      themes: {
        light: "light",
        dark: "dark",
      },
      defaultTheme: "light",
    }),
    (Story, context) => {
      const { appCoreFromArgs } =
        context.parameters as AppCoreFromArgsStoryParameters;
      const appCore = {
        ...((context.parameters.appCore ?? {}) as AppCoreStoryParameters),
        ...appCoreFromArgs?.(context.args),
      };
      const selectedTheme = context.globals.theme === "dark" ? "dark" : "light";
      return (
        <AppCoreStoryProviders
          apiRoutes={appCore.apiRoutes}
          enabledFlags={appCore.enabledFlags}
          key={appCoreFromArgs ? argsKey(context.args) : undefined}
          navigationAdapter={memoryNavigation.adapter}
          queryData={appCore.queryData}
        >
          <div className="bg-background">
            <ThemeProvider
              forcedTheme={
                (context.parameters as ThemeStoryParameters).themeInteractive
                  ? undefined
                  : selectedTheme
              }
            >
              <TooltipProvider>
                <Story />
              </TooltipProvider>
              <Toaster />
            </ThemeProvider>
          </div>
        </AppCoreStoryProviders>
      );
    },
  ],
  beforeEach: () => {
    if (memoryNavigation.getCurrentHref() !== "/") {
      memoryNavigation.replace("/");
    }
  },
};

export default preview;

function argsKey(args: Record<string, unknown>): string {
  return JSON.stringify(args);
}

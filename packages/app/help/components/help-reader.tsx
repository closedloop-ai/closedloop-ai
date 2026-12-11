"use client";

import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { MarkdownContent } from "@repo/design-system/components/ui/primitives/markdown-content";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  FileQuestionIcon,
  FileWarningIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  type ComponentPropsWithoutRef,
  type ReactNode,
  useEffect,
  useRef,
} from "react";
import type { DocsHelpPage } from "../lib/docs-help-payload";
import { getTextContent } from "../lib/heading-text";
import { ViewOnlineAction } from "./help-view-online-action";

const CSS_ESCAPE_RE = /[^a-zA-Z0-9\-_]/g;

export const HELP_SURFACE_V2_PAGE_MALFORMED_TEST_ID =
  "help-surface-v2-page-malformed";

export const HELP_SURFACE_V2_PAGE_ERROR_TEST_ID = "help-surface-v2-page-error";

export type SlugifyHeading = (text: string) => string;

type HelpReaderProps = {
  page: DocsHelpPage;
  docsSiteUrl: string;
  pendingHeadingSlug: string | null;
  onHeadingHandled: () => void;
  slugifyHeading: SlugifyHeading;
};

export function HelpReader({
  page,
  docsSiteUrl,
  pendingHeadingSlug,
  onHeadingHandled,
  slugifyHeading,
}: Readonly<HelpReaderProps>) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!pendingHeadingSlug) {
      return;
    }
    const container = containerRef.current;
    if (container) {
      const target = container.querySelector(
        `#${cssEscape(pendingHeadingSlug)}`
      );
      target?.scrollIntoView({ block: "start" });
    }
    onHeadingHandled();
  }, [pendingHeadingSlug, onHeadingHandled]);

  return (
    <article className="flex min-h-0 flex-1 flex-col" ref={containerRef}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-border/60 border-b px-6 py-4">
        <div className="min-w-0 space-y-1">
          <h1 className="font-semibold text-foreground text-xl tracking-tight">
            {page.title}
          </h1>
          {page.description ? (
            <p className="text-muted-foreground text-sm">{page.description}</p>
          ) : null}
        </div>
        <ViewOnlineAction docsSiteUrl={docsSiteUrl} path={page.path} />
      </header>
      <div className="min-w-0 overflow-auto px-6 py-5">
        <MarkdownContent
          className="max-w-3xl text-sm"
          components={markdownHeadingComponents(slugifyHeading)}
          text={page.renderBody ?? page.body}
        />
      </div>
    </article>
  );
}

export function HelpReaderLoading() {
  return (
    <div aria-hidden className="flex flex-1 flex-col gap-4 px-6 py-5">
      <Skeleton className="h-7 w-64" />
      <Skeleton className="h-4 w-full max-w-2xl" />
      <Skeleton className="h-4 w-full max-w-xl" />
      <Skeleton className="h-4 w-full max-w-2xl" />
      <Skeleton className="h-4 w-40" />
    </div>
  );
}

export function HelpReaderMissing({
  detail,
  docsSiteUrl,
}: Readonly<{ detail: string; docsSiteUrl: string }>) {
  return (
    <EmptyState
      action={<ViewOnlineAction docsSiteUrl={docsSiteUrl} />}
      description={`${detail} View the latest docs online.`}
      icon={FileQuestionIcon}
      title="Page not found"
      titleAs="h2"
    />
  );
}

export function HelpReaderMalformed({
  docsSiteUrl,
}: Readonly<{ docsSiteUrl: string }>) {
  return (
    <div data-testid={HELP_SURFACE_V2_PAGE_MALFORMED_TEST_ID}>
      <EmptyState
        action={<ViewOnlineAction docsSiteUrl={docsSiteUrl} />}
        description="This page came back in a shape this version of the app can't render. The rest of the docs still work — or read this one online."
        icon={FileWarningIcon}
        title="This page can't be displayed"
        titleAs="h2"
      />
    </div>
  );
}

export function HelpReaderUnavailable({
  docsSiteUrl,
}: Readonly<{ docsSiteUrl: string }>) {
  return (
    <div data-testid={HELP_SURFACE_V2_PAGE_ERROR_TEST_ID}>
      <EmptyState
        action={<ViewOnlineAction docsSiteUrl={docsSiteUrl} />}
        description="Something went wrong loading this page. This is on our end and usually temporary."
        icon={TriangleAlertIcon}
        title="Couldn't load this page"
        titleAs="h2"
      />
    </div>
  );
}

function markdownHeadingComponents(slugifyHeading: SlugifyHeading) {
  const idProps = (children: ReactNode) => ({
    id: slugifyHeading(getTextContent(children)),
  });
  return {
    h1: (props: ComponentPropsWithoutRef<"h1">) => (
      <h2 {...idProps(props.children)}>{props.children}</h2>
    ),
    h2: (props: ComponentPropsWithoutRef<"h2">) => (
      <h3 {...idProps(props.children)}>{props.children}</h3>
    ),
    h3: (props: ComponentPropsWithoutRef<"h3">) => (
      <h4 {...idProps(props.children)}>{props.children}</h4>
    ),
    h4: (props: ComponentPropsWithoutRef<"h4">) => (
      <h5 {...idProps(props.children)}>{props.children}</h5>
    ),
  };
}

function cssEscape(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(CSS_ESCAPE_RE, "\\$&");
}

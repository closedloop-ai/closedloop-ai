import type { Args, ReactRenderer, StoryObj } from "@storybook/react";
import { createElement } from "react";
import type {
  ComponentAnnotations,
  DecoratorFunction,
  StoryAnnotations,
} from "storybook/internal/types";
import { combineParameters } from "storybook/preview-api";

const toArray = <T,>(value: T | readonly T[] | undefined): T[] => {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? [...value] : [value as T];
};

type AnySourceMeta = ComponentAnnotations<ReactRenderer, Args>;
type AnySourceStory = StoryAnnotations<ReactRenderer, Args>;
type AnySourceDecorator = DecoratorFunction<ReactRenderer, Args>;

export function fromSource(
  meta: AnySourceMeta,
  source: AnySourceStory
): AnySourceStory {
  const { name: _sourceName, story: _legacyStory, ...rest } = source;
  const args: Args = { ...meta.args, ...source.args };
  const component = meta.component;
  const render =
    rest.render ??
    meta.render ??
    (component ? (args: Args) => createElement(component, args) : undefined);

  return {
    ...rest,
    ...(render ? { render } : {}),
    args,
    argTypes: { ...meta.argTypes, ...source.argTypes },
    globals: { ...meta.globals, ...source.globals },
    parameters: combineParameters(
      meta.parameters ?? {},
      source.parameters ?? {}
    ),
    decorators: [
      ...toArray<AnySourceDecorator>(source.decorators),
      ...toArray<AnySourceDecorator>(meta.decorators),
    ],
    loaders: [...toArray(meta.loaders), ...toArray(source.loaders)],
    beforeEach: [...toArray(meta.beforeEach), ...toArray(source.beforeEach)],
  };
}

export type PlannedPageProps = {
  page: string;
  pageType: string;
  state: string;
  note: string;
};

export const PlannedPage = ({
  page,
  pageType,
  state,
  note,
}: PlannedPageProps) => (
  <div className="mx-auto flex max-w-2xl flex-col gap-3 p-6">
    <p className="font-medium text-muted-foreground text-xs uppercase tracking-[0.2em]">
      {pageType}
    </p>
    <h1 className="font-semibold text-2xl tracking-tight">
      {page} · {state}
    </h1>
    <div className="space-y-2 rounded-lg border border-dashed p-4 text-sm">
      <p className="font-medium">Planned. No story renders this yet.</p>
      <p className="text-muted-foreground">{note}</p>
    </div>
  </div>
);

export function planned(props: PlannedPageProps): StoryObj {
  return {
    parameters: { controls: { disable: true } },
    render: () => <PlannedPage {...props} />,
  };
}

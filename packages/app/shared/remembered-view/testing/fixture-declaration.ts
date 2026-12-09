import { z } from "zod";
import { defineRememberedView } from "../remembered-view-declaration";
import { rememberedField } from "../remembered-view-field";

const STRING_LIST = z.array(z.string());
const FOLDED = z.record(z.string(), STRING_LIST);

export const FIXTURE_DEFAULT_WINDOW = "7d";

export const FIXTURE_VIEW = defineRememberedView({
  fields: {
    folded: rememberedField<Record<string, string[]>>({
      default: {},
      optionsMenu: true,
      parse: (raw) => {
        const parsed = FOLDED.safeParse(raw);
        return parsed.success ? parsed.data : undefined;
      },
      unit: "layout",
    }),
    layout: rememberedField<string>({
      default: "none",
      optionsMenu: true,
      parse: (raw) => (typeof raw === "string" ? raw : undefined),
      unit: "layout",
    }),
    size: rememberedField<number>({
      default: 25,
      optionsMenu: false,
      parse: (raw) => [25, 50, 100].find((size) => size === raw),
    }),
    tags: rememberedField<string[]>({
      default: [],
      fitUniverse: (value, members) => {
        const kept = value.filter((tag) => members.has(tag));
        return kept.length === 0 ? undefined : kept;
      },
      optionsMenu: true,
      parse: (raw) => {
        const parsed = STRING_LIST.safeParse(raw);
        return parsed.success ? parsed.data : undefined;
      },
    }),
    window: rememberedField<string>({
      default: FIXTURE_DEFAULT_WINDOW,
      legacy: { envelope: true, suffix: ":window" },
      optionsMenu: false,
      parse: (raw) => ["7d", "30d", "90d"].find((window) => window === raw),
    }),
  },
  id: "fixture",
  keyPrefix: "fixture:view:",
  route: "/list",
  units: {
    layout: {
      url: {
        overlay: (linked, base) => ({
          folded: { ...base.folded, ...linked.folded },
          layout: linked.layout ?? base.layout,
        }),
        params: ["layout", "folded"],
        read: (params) => {
          const layout = params.get("layout");
          if (layout === null || layout === "junk") {
            return;
          }
          const folded = params.getAll("folded");
          return {
            folded: folded.length > 0 ? { [layout]: folded } : {},
            layout,
          };
        },
        write: (params, values) => {
          params.delete("layout");
          params.delete("folded");
          if (values.layout === "none") {
            return;
          }
          params.set("layout", values.layout);
          for (const key of values.folded[values.layout] ?? []) {
            params.append("folded", key);
          }
        },
      },
    },
    size: {
      url: {
        params: ["size"],
        read: (params) => {
          const raw = params.get("size");
          const size = Number(raw);
          return raw !== null && Number.isFinite(size) ? { size } : undefined;
        },
        write: (params, values) => {
          params.delete("size");
          if (values.size !== 25) {
            params.set("size", String(values.size));
          }
        },
      },
    },
  },
});

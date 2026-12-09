export type DmgContentEntry = {
  x: number;
  y: number;
  type?: string;
  path?: string;
};

export default function parkDmgHiddenFiles(context: {
  packager: {
    config: { dmg?: { contents?: DmgContentEntry[] | null } | null };
  };
}): void;

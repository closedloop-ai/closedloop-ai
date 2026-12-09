export type DevToolsControl = {
  readonly id: string;
  readonly label: string;
};

export type DevToolsSection = {
  readonly id: string;
  readonly title: string;
  readonly storageKey: string;
  readonly controls: readonly DevToolsControl[];
  readonly highlight?: {
    readonly useControls: () => readonly DevToolsControl[];
    readonly showAllLabel: string;
    readonly heading: string;
  };
  readonly useDefaultValue?: (controlId: string) => boolean | undefined;
};

export type DevToolsRegistry = ReadonlyMap<string, DevToolsSection>;

export function createDevToolsRegistry(
  sections: readonly DevToolsSection[]
): DevToolsRegistry {
  const registry = new Map<string, DevToolsSection>();
  const storageKeys = new Set<string>();
  for (const section of sections) {
    if (registry.has(section.id)) {
      throw new Error(`Duplicate Dev Tools section id "${section.id}".`);
    }
    if (storageKeys.has(section.storageKey)) {
      throw new Error(
        `Dev Tools section "${section.id}" reuses storage key "${section.storageKey}".`
      );
    }
    registry.set(section.id, section);
    storageKeys.add(section.storageKey);
  }
  return registry;
}

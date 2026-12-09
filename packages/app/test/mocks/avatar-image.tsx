type AvatarModule = typeof import("@repo/design-system/components/ui/avatar");

export async function avatarImageMockModule(
  importOriginal: <T>() => Promise<T>
) {
  return {
    ...(await importOriginal<AvatarModule>()),
    AvatarImage: ({ alt, src }: { alt: string; src?: string }) =>
      src ? (
        // biome-ignore lint/performance/noImgElement: must be the raw element Radix itself renders — a next/image wrapper would not carry the alt through verbatim, which is the whole subject.
        // biome-ignore lint/correctness/useImageSize: a test double for a node the DS sizes with a class; dimensions would be fiction and no consumer measures layout.
        <img alt={alt} src={src} />
      ) : null,
  };
}

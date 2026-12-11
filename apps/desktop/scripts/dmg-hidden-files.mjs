const HIDDEN_FILE_POSITIONS = [
  { x: 130, y: 500, type: "position", path: ".background.tiff" },
  { x: 240, y: 500, type: "position", path: ".VolumeIcon.icns" },
  { x: 350, y: 500, type: "position", path: ".DS_Store" },
  { x: 460, y: 500, type: "position", path: ".Trashes" },
  { x: 130, y: 620, type: "position", path: ".fseventsd" },
];

export default function parkDmgHiddenFiles(context) {
  const contents = context.packager.config.dmg?.contents;
  if (contents == null) {
    throw new Error(
      "dmg-hidden-files.mjs appends to dmg.contents, which electron-builder.yml must declare"
    );
  }
  for (const entry of HIDDEN_FILE_POSITIONS) {
    if (!contents.some((existing) => existing.path === entry.path)) {
      contents.push(entry);
    }
  }
}

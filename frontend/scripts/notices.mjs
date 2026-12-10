import {appendFile, readFile} from "node:fs/promises";

// Vite inventories bundled JavaScript modules. Source, CSS and bundled fonts also require notices.
for (const [component, path] of [
  ["shadcn/ui base-nova button", "licenses/shadcn-MIT.txt"],
  ["Hedvig Letters Serif", "licenses/hedvig-letters-serif-OFL.txt"],
  ["Tailwind CSS", "node_modules/tailwindcss/LICENSE"],
]) {
  const notice = await readFile(path, "utf8");
  await appendFile("dist/third-party-notices.md", "\n## " + component + "\n\n" + notice.trim() + "\n");
}

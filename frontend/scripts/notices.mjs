import {appendFile, readFile} from "node:fs/promises";

// Vite inventories bundled JavaScript modules. These two components enter the build as source and CSS.
for (const [component, path] of [
  ["shadcn/ui base-nova button", "licenses/shadcn-MIT.txt"],
  ["Tailwind CSS", "node_modules/tailwindcss/LICENSE"],
]) {
  const notice = await readFile(path, "utf8");
  await appendFile("dist/third-party-notices.md", "\n## " + component + "\n\n" + notice.trim() + "\n");
}

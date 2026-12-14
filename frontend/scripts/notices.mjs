import { appendFile, readFile } from "node:fs/promises"

// Vite covers the bundled modules. Retain the source template and CSS/font notices too.
const extra = [
  ["Hey API Fetch client", "generator/node_modules/@hey-api/openapi-ts/LICENSE.md"],
  ["shadcn/ui", "LICENSE.shadcn.md"],
  ["Inter Variable", "node_modules/@fontsource-variable/inter/LICENSE"],
  ["Tailwind CSS", "node_modules/tailwindcss/LICENSE"],
  ["tw-animate-css", "node_modules/tw-animate-css/LICENSE"],
]
const file = "dist/notices.txt"
for (const [name, path] of extra) {
  await appendFile(file, "\n## " + name + "\n\n" + (await readFile(path, "utf8")))
}

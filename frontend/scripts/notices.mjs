import { appendFile, readFile } from "node:fs/promises"

const extra = [
  ["Inter", "scripts/inter.txt"],
  ["Lucide icons", "scripts/lucide.txt"],
  ["Hey API Fetch client", "generator/node_modules/@hey-api/openapi-ts/LICENSE.md"],
]
const file = "dist/notices.txt"
for (const [name, path] of extra) {
  await appendFile(file, "\n## " + name + "\n\n" + (await readFile(path, "utf8")))
}

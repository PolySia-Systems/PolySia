import { appendFile, readFile } from "node:fs/promises"

const extra = [["Hey API Fetch client", "generator/node_modules/@hey-api/openapi-ts/LICENSE.md"]]
const file = "dist/notices.txt"
for (const [name, path] of extra) {
  await appendFile(file, "\n## " + name + "\n\n" + (await readFile(path, "utf8")))
}

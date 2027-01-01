import { expect, test } from "./owner.ts"
import { readFile, readdir } from "node:fs/promises"

test("the entry is fresh and every shipped asset and notice is served intact", async ({
  request,
}) => {
  const response = await request.get("/")
  expect(response.status()).toBe(200)
  expect(response.headers()["cache-control"]).toContain("no-store")
  expect(await response.body()).toEqual(await readFile("dist/index.html"))
  const files = await readdir("dist", { recursive: true, withFileTypes: true })
  for (const file of files) {
    if (!file.isFile()) continue
    const name = (file.parentPath + "/" + file.name).replaceAll("\\", "/")
    if (!name.startsWith("dist/assets/")) continue
    const url = name.slice("dist".length)
    const asset = await request.get(url)
    expect(asset.status()).toBe(200)
    expect(await asset.body()).toEqual(await readFile(name))
    if (process.env.POLYSIA_TEST_URL) {
      const tag = asset.headers().etag
      expect(tag).toMatch(/^"[0-9a-f]{64}"$/)
      expect((await request.get(url, { headers: { "If-None-Match": tag } })).status()).toBe(304)
    }
  }
  const notices = await request.get("/notices.txt")
  expect(notices.status()).toBe(200)
  expect(await notices.body()).toEqual(await readFile("dist/notices.txt"))
  expect((await notices.body()).length).toBeGreaterThan(0)
  expect((await request.get("/assets/missing-12345678.js")).status()).toBe(404)
})

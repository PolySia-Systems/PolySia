import {test, expect} from "@playwright/test";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";

test("prepare, retry and independently verify the downloaded owner backup", async ({page, request}, testInfo) => {
  await page.goto("/operations");
  const button = page.getByRole("button", {name:"Prepare backup"});
  const link = page.getByRole("link", {name:"Download SQL backup"});
  const error = await request.post("/operations/backup", {headers:{Origin:"https://other.invalid"}});
  expect(error.status()).toBe(403);
  expect((await request.get("/operations/backup")).status()).toBe(405);
  await page.route("**/operations/backup", route => route.abort(), {times:1});
  await button.click();
  await expect(page.getByText(/You can retry here/)).toBeVisible();
  await expect(link).toBeHidden();
  const response = page.waitForResponse(resp => resp.url().endsWith("/operations/backup") && resp.ok());
  await button.focus();
  await page.keyboard.press("Enter");
  expect((await response).headers()["cache-control"]).toContain("no-store");
  await expect(link).toBeVisible();
  await expect(button).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  const waiting = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  const download = await waiting;
  const file = process.env.POLYSIA_OWNER_BACKUP_FILE || testInfo.outputPath("private-owner.sql");
  await download.saveAs(file);
  const bytes = await readFile(file);
  expect(bytes.subarray(0, bytes.indexOf(10) + 1).toString()).toBe("-- PolySia Shadow workspace backup v1 PostgreSQL 19\n");
  const checksum = createHash("sha256").update(bytes).digest("hex");
  await expect(page.locator("#backup-sha")).toHaveText(checksum);
  expect(download.suggestedFilename()).toBe("polysia-" + checksum + ".sql");
  const previousUrl = await link.getAttribute("href");
  const previousTime = await page.locator("#backup-time").innerText();
  await page.route("**/operations/backup", route => route.fulfill({status:503, contentType:"application/json",
    body:JSON.stringify({error:"Backup temporarily unavailable."})}), {times:1});
  await button.click();
  await expect(page.getByText(/previous backup is still available/)).toBeVisible();
  expect(await link.getAttribute("href")).toBe(previousUrl);
  await expect(page.locator("#backup-time")).toHaveText(previousTime);
  await expect(page.locator("#backup-sha")).toHaveText(checksum);
  await page.route("**/operations/backup", route => route.fulfill({status:200, headers:{
    "Content-Type":"application/octet-stream", "Content-Length":"3", "X-Backup-SHA256":"0".repeat(64)
  }, body:"bad"}), {times:1});
  await button.click();
  await expect(page.getByText(/differs from its SHA-256/)).toBeVisible();
  expect(await link.getAttribute("href")).toBe(previousUrl);
  await expect(page.locator("#backup-sha")).toHaveText(checksum);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath("owner-backup-ready.png"),fullPage:true});
});

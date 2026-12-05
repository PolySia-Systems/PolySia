import {test, expect} from "@playwright/test";
import {readFile} from "node:fs/promises";
import path from "node:path";

// Isolated interaction regression. Zero-valued records deliberately exercise valid zero,
// an absent rank, and the budget handoff. This is separate from the real-source journey.
test("isolated UI keeps scope, wallet and exact budget through an outage", async ({page}, testInfo) => {
  const base = "http://127.0.0.1:19812";
  const assets = path.resolve(import.meta.dirname, "../../polysia/static");
  const wallets = ["0x" + "1".repeat(40), "0x" + "2".repeat(40)];
  const rows = wallets.map((address,i) => ({address, name:address, pnl:"0", volume:"0", rank:i+1}));
  const observed_at = "2026-01-01T00:00:00Z";
  const board = {rows, source:"Test source", observed_at, next_cursor:"second", stale:false};
  let offline = true, saved, selected;
  await page.route(base + "/**", async route => {
    const url = new URL(route.request().url()), resource = url.pathname;
    if (resource === "/explore" || resource.startsWith("/assets/")) {
      const file = resource === "/explore" ? "explore.html" : path.basename(resource);
      const types = {html:"text/html",js:"text/javascript",css:"text/css",woff2:"font/woff2",svg:"image/svg+xml"};
      return route.fulfill({body:await readFile(path.join(assets,file)),contentType:types[file.split(".").at(-1)]});
    }
    const name = resource.split("/").at(-1);
    if (name === "explore-board" && offline) return route.fulfill({status:503,json:{error:"Test source is temporarily unavailable."}});
    if (name === "explore-board") return route.fulfill({json:url.searchParams.has("cursor") ? {...board, next_cursor:null} : board});
    if (name === "explore-search") return route.fulfill({json:{profiles:[rows[1]],source:"Test profiles", observed_at}});
    if (name === "explore-wallet") return route.fulfill({json:{...board,rows:[{...rows[1],rank:null}]}});
    if (name === "explore-sample") return route.fulfill({json:{outcome:"Insufficient evidence", reason:"Test sample has no eligible buy.",
      budget:url.searchParams.get("budget"),entry_usd:"3.27",policy:url.searchParams.get("policy"),sample_size:0,source:"Test sample",observed_at}});
    if (name === "selection") { selected = route.request().postDataJSON(); return route.fulfill({json:{}}); }
    if (name === "draft") { saved = route.request().postDataJSON(); return route.fulfill({json:{}}); }
    return route.fulfill({contentType:"text/html",body:"<title>Test destination</title>"});
  });
  await page.goto(base + "/explore");
  await expect(page.getByRole("status").filter({hasText:"temporarily unavailable"})).toBeVisible();
  offline = false;
  await page.getByRole("button",{name:"Reload board"}).click();
  await page.locator("#rankings input").first().check();
  await expect(page.locator("#compare")).toContainText("0 USDC");
  const source = await page.locator("#source").innerText();
  offline=true;
  await page.getByRole("button",{name:"Next page"}).click();
  await page.getByRole("button",{name:"Retry next page"}).click();
  await expect(page.locator("#rankings tr")).toHaveCount(2);
  await expect(page.locator("#compare article")).toHaveCount(1);
  await expect(page.locator("#source")).toHaveText(source);
  offline=false;
  await page.getByRole("button",{name:"Retry next page"}).click();
  await expect(page.locator("#next")).toBeHidden();
  await page.getByRole("combobox",{name:"Instrument"}).selectOption("perps");
  await expect(page.locator("#compare article")).toHaveCount(0);
  await page.getByRole("combobox",{name:"Instrument"}).selectOption("predictions");
  await page.getByLabel("Profile name or wallet address").fill("test");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.locator("#search-results button").click();
  await expect(page.locator("#evidence")).toContainText("Unranked");
  await page.getByLabel("Simulation budget (USD)").fill("3.27");
  await page.getByLabel("Holding preference").selectOption("exit_on_later_sale");
  await page.getByRole("button",{name:"Check budget"}).click();
  await expect(page.locator("#fit")).toContainText("$3.27");
  await page.screenshot({path:testInfo.outputPath("offline-desktop.png"),fullPage:true});
  await page.setViewportSize({width:375,height:812});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath("offline-narrow.png"),fullPage:true});
  await page.getByRole("button",{name:"Save same-budget draft"}).click();
  await expect(page).toHaveURL(base + "/#saved");
  expect(selected).toMatchObject({address:wallets[1],period:"week"});
  expect(saved).toMatchObject({address:wallets[1],budget_usd:"3.27",entry_usd:"3.27",policy:"exit_on_later_sale"});
});

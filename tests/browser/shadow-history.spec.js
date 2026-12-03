import {test, expect} from "@playwright/test";

test("recover an older directory page and return to the selected evidence by keyboard", async ({page}) => {
  const first = (await (await page.request.get("/api/runs")).json()).runs[0];
  expect(first).toBeTruthy();
  const next = first.started_ms + ":" + first.id;
  const older = {...first, id:"ad40d4ef-0d5f-455e-b152-fe82860bcd6b", name:"Earlier replay"};
  const requests = [];
  let continuationReads = 0;
  page.on("request", r => {
    const {pathname} = new URL(r.url());
    if (pathname.startsWith("/api/")) requests.push(r.method()+" "+pathname);
  });
  await page.route(/\/api\/runs(?:\?|$)/, route => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    if (!cursor) return route.fulfill({json:{runs:[first], next_cursor:next}});
    expect(cursor).toBe(next);
    if (++continuationReads===1) return route.fulfill({status:503, json:{error:"Offline"}});
    return route.fulfill({json:{runs:[older], next_cursor:null}});
  });
  await page.setViewportSize({width:390, height:844});
  await page.goto("/#runs");
  const directory = page.locator("#run-directory");
  const inspect = directory.getByRole("button",{name:"Inspect"});
  await inspect.press("Enter");
  const heading = page.locator("#run-evidence h3");
  await expect(heading).toBeFocused();
  await page.getByRole("button",{name:"Back to saved runs"}).press("Enter");
  await expect(inspect).toBeFocused();
  const selected = await heading.textContent();
  await directory.getByRole("button",{name:"Older runs"}).press("Enter");
  await expect(directory.getByRole("status")).toContainText("Still showing page 1");
  await expect(directory.locator("[data-run]")).toHaveAttribute("data-run",first.id);
  await expect(heading).toHaveText(selected);
  await directory.getByRole("button",{name:"Retry directory"}).press("Enter");
  await expect(directory.getByRole("status")).toHaveText("Page 2 · 1 run · End of history");
  await expect(directory.getByRole("heading")).toBeFocused();
  await expect(directory.locator("[data-run]")).toHaveAttribute("data-run",older.id);
  await expect(heading).toHaveText(selected);
  await directory.getByRole("button",{name:"Newer runs"}).press("Enter");
  await expect(directory.locator("[data-run]")).toHaveAttribute("data-run",first.id);
  expect(continuationReads).toBe(2);
  expect(requests.filter(path=>!["GET /api/run","GET /api/runs","GET /api/workspace"].includes(path))).toEqual([]);
});

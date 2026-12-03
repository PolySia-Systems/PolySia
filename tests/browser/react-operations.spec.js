import {test, expect} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("the built Operations journey is accessible and its classic route stays usable", async ({page,request},testInfo) => {
  for (const width of [320,390,768,1366]) {
    await page.setViewportSize({width,height:844});
    const response=await page.goto("/operations");
    expect(response.status()).toBe(200);
    await expect(page.locator("main[data-ui=react]")).toBeVisible();
    await expect(page.locator("#update-status")).not.toHaveText("Reading update status…");
    const health=await (await request.get("/health")).json();
    const revision = health.release.source_revision;
    if (revision !== null) expect(revision).toMatch(/^[a-f0-9]{40}$/);
    await expect(page.locator(".build-id code")).toHaveText(revision ?? "Unversioned working copy");
    const geometry=await page.locator(".mast").evaluate(mast=>{
      const bounds=mast.getBoundingClientRect();
      return [...mast.querySelectorAll("a")].every(link=>{
        const box=link.getBoundingClientRect();
        return box.top>=bounds.top && box.bottom<=bounds.bottom && box.right<=innerWidth && box.left>=0;
      }) && document.documentElement.scrollWidth<=innerWidth;
    });
    expect(geometry).toBe(true);
    if(width===390 || width===1366) {
      const results=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]).analyze();
      expect(results.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)}))).toEqual([]);
      await page.screenshot({path:testInfo.outputPath("operations-"+width+".png"),fullPage:true});
    }
  }
  await page.goto("/operations?ui=classic");
  await expect(page.locator("main[data-ui=react]")).toHaveCount(0);
  await expect(page.locator("#backup-download")).toBeEnabled();
  await expect(page.locator("#update-status")).not.toHaveText("Reading update status…");
});

test("the installed release exposes the bundled dependency notices", async ({request}) => {
  const response = await request.get("/ui/third-party-notices.txt");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/plain");
  const notices = await response.text();
  for (const component of ["react-dom", "@base-ui/react", "lucide-react", "shadcn/ui", "Tailwind CSS"])
    expect(notices).toContain(component);
  expect(notices).toContain("Copyright (c) 2023 shadcn");
});

test("unknown release submission waits for a new observation before another request", async ({page})=>{
  const id="a".repeat(32), target="b".repeat(40);
  let submits=0;
  let unavailable=false;
  let observed={phase:"staged",id,target};
  await page.route("**/api/release-status",route=>unavailable
    ? route.fulfill({status:503,json:{error:"Offline during reconciliation"}})
    : route.fulfill({json:observed}));
  await page.route("**/api/release-request",route=>{
    submits++;
    unavailable=true;
    expect(route.request().postDataJSON()).toEqual({id});
    observed={phase:"requested",id,target};
    return route.abort();
  });
  await page.goto("/operations");
  await page.getByRole("button",{name:"Install staged release"}).click();
  await expect(page.locator("#update-status")).toContainText("Installation request unconfirmed");
  await expect(page.locator("#update-apply")).toBeHidden();
  unavailable=false;
  await page.locator("#update-refresh").click();
  await expect(page.locator("#update-status")).toContainText("Request saved");
  expect(submits).toBe(1);
});

test("the classic fallback works when the packaged React entry cannot load", async ({page}) => {
  await page.route("**/ui/*.js", route => route.abort());
  await page.goto("/operations");
  await page.getByRole("link", {name: "Open the classic Operations page"}).click();
  await expect(page).toHaveURL(/ui=classic/);
  await expect(page.getByRole("heading", {name: "Workspace backup"})).toBeVisible();
  await expect(page.locator("#update-status")).not.toHaveText("Reading update status…");
});

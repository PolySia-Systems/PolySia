import {test, expect} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("the installed Operations view identifies the build, readiness and execution boundary", async ({page,request},testInfo) => {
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
    const geometry=await page.getByRole("banner").evaluate(mast=>{
      const bounds=mast.getBoundingClientRect();
      const links=[...mast.querySelectorAll("nav a")].map(link=>link.getBoundingClientRect());
      const phoneFits=innerWidth>500 || links.every(link=>
        link.top===links[0].top && link.width>=44 && link.height>=44);
      return [...mast.querySelectorAll("a")].every(link=>{
        const box=link.getBoundingClientRect();
        return box.top>=bounds.top && box.bottom<=bounds.bottom && box.right<=innerWidth && box.left>=0;
      }) && phoneFits && document.documentElement.scrollWidth<=innerWidth;
    });
    expect(geometry).toBe(true);
    if(width===390 || width===1366) {
      const results=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]).analyze();
      expect(results.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)}))).toEqual([]);
      await page.screenshot({path:testInfo.outputPath("operations-"+width+".png"),fullPage:true});
    }
  }
  await expect(page.getByRole("heading", {name: "Workspace ready"})).toBeVisible();
  await expect(page.getByRole("heading", {name: "Shadow mode"})).toBeVisible();
  await expect(page.getByText("Funded trading is disabled.")).toBeVisible();
  await expect(page.locator("#update-status time")).toHaveText(/^\d{2}:\d{2}:\d{2} UTC · \d{4}-\d{2}-\d{2}$/);
  await expect(page.locator("#update-status time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/);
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

test("service diagnostics and retry remain available if the packaged workspace cannot load", async ({page}) => {
  const writes = [];
  page.on("request", request => {if (request.method() !== "GET") writes.push(request.url());});
  await page.route("**/ui/*.js", route => route.abort());
  await page.goto("/operations");
  await expect(page.getByText("python3 tools/ops.py status --json")).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(0);
  await page.getByRole("link", {name: "Read service health"}).click();
  await expect(page.locator("body")).toContainText('"live_enabled": false');
  await page.goBack();
  await page.unroute("**/ui/*.js");
  await page.getByRole("link", {name: "Retry Operations"}).click();
  await expect(page.getByRole("button", {name: "Prepare backup"})).toBeEnabled();
  expect(writes).toEqual([]);
});

test("reviewed diagnostics omit extra fields and remain selectable without a clipboard", async ({page}) => {
  const ref = "c".repeat(32);
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {value: undefined}));
  await page.route("**/api/release-status", route => route.fulfill({status: 503, json: {
    error: "Local release status unavailable.", private_note: "private-fixture",
    diagnostic: {scope: "release-status", reason: "database_unavailable", reference: ref,
      observed_at: "2026-12-01T10:00:00Z", next_action: "Read back the current installation.",
      internal: "private-fixture"},
  }}));
  await page.goto("/operations");
  const release = page.getByRole("region", {name: "Software update"});
  await release.getByText("Review diagnostics").click();
  const text = release.getByRole("textbox", {name: "Diagnostic text"});
  await expect(text).toHaveValue(new RegExp(ref));
  await expect(text).not.toHaveValue(/private-fixture/);
  await release.getByRole("button", {name: "Copy diagnostics"}).click();
  await expect(text).toBeFocused();
  await expect(release.getByText("Select and copy the diagnostic text.")).toBeVisible();
  expect(await text.evaluate(el => el.selectionEnd - el.selectionStart)).toBe((await text.inputValue()).length);
});

test("an invalid optional diagnostic retains the release error and a selectable partial report", async ({page}) => {
  await page.route("**/api/release-status", route => route.fulfill({status: 503, json: {
    error: "Release readback unavailable.", diagnostic: {reference: "private-fixture"}
  }}));
  await page.goto("/operations");
  const release = page.getByRole("region", {name: "Software update"});
  await expect(release.getByText(/Release readback unavailable/)).toBeVisible();
  await release.getByText("Review diagnostics").click();
  await expect(release.getByRole("textbox")).toHaveValue(/Diagnostic detail unavailable/);
  await expect(release.getByRole("textbox")).not.toHaveValue(/private-fixture/);
  await expect(page.getByRole("button", {name:"Prepare backup"})).toBeEnabled();
});

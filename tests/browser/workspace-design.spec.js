import {test, expect} from "@playwright/test";

const destinations = ["Discovery", "Saved workspace", "Shadow runs", "Wallets", "Operations"];

async function checkDestinations(links,width) {
  const labels=width<=500 ? ["Discovery","Saved","Shadow","Wallets","Operations"] : destinations;
  await expect(links).toHaveText(labels,{useInnerText:true});
  for (const [index,name] of destinations.entries()) await expect(links.nth(index)).toHaveAccessibleName(name);
}

test("workspace destinations, keyboard entry and operator controls survive narrow layouts", async ({page}) => {
  for (const width of [320, 390, 768, 1366]) {
    await page.setViewportSize({width, height: 844});
    await page.goto("/operations");
    const workspace = page.getByRole("navigation", {name: "Workspace"});
    await checkDestinations(workspace.getByRole("link"),width);
    await expect(page.getByRole("link", {name: "Operations", exact: true})).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", {name: "Skip to operations"})).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    const grafana = page.getByRole("link", {name: "Open Grafana in a new tab"});
    if (await grafana.count()) {
      await page.keyboard.press("Tab");
      await expect(grafana).toBeFocused();
    }
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", {name: "Prepare backup"})).toBeFocused();
    const layout = await workspace.evaluate(nav => ({
      width: document.documentElement.scrollWidth,
      viewport: innerWidth,
      targetHeights: [...nav.querySelectorAll("a")].map(link => link.getBoundingClientRect().height)
    }));
    expect(layout.width).toBeLessThanOrEqual(layout.viewport);
    expect(Math.min(...layout.targetHeights)).toBeGreaterThanOrEqual(44);
  }
  const header = page.getByRole("banner");
  for (const name of ["Wallets", "Saved workspace", "Shadow runs", "Discovery", "Operations"]) {
    await header.getByRole("link", {name, exact: true}).click();
    await expect(header.getByRole("link", {name, exact: true})).toHaveAttribute("aria-current", "page");
    await checkDestinations(header.getByRole("navigation").getByRole("link"),1366);
  }
});

test("update information recovers independently of the available backup control", async ({page}) => {
  await page.route("**/api/release-status", route => route.fulfill({json: {phase: "withdrawn"}}));
  await page.route("**/api/release-status", route => route.abort(), {times: 1});
  await page.goto("/operations");
  await expect(page.locator("#update-status")).toContainText("Update status unknown");
  await expect(page.getByRole("link", {name: "Read release diagnostics"})).toHaveAttribute("href", "/api/release-status");
  await expect(page.getByRole("button", {name: "Prepare backup"})).toBeEnabled();
  await page.getByRole("button", {name: "Refresh update status"}).click();
  await expect(page.locator("#update-status")).toContainText("withdrew");
  await expect(page.getByRole("button", {name: "Install staged release"})).toBeHidden();
});

test("a stale update stays identifiable and cannot be installed", async ({page}) => {
  const target = "a".repeat(40);
  let response = {phase: "staged", id: "fixture-offer", target, detail: "Checked on QA"};
  let unavailable = false;
  await page.route("**/api/release-status", route => unavailable
    ? route.fulfill({status: 503, json: {error: "Temporarily offline"}})
    : route.fulfill({json: response}));
  await page.goto("/operations");
  const status = page.locator("#update-status");
  const install = page.getByRole("button", {name: "Install staged release"});
  const refresh = page.getByRole("button", {name: "Refresh update status"});
  await expect(install).toBeEnabled();
  await expect(status).toContainText(target);
  unavailable = true;
  await refresh.click();
  await expect(install).toBeHidden();
  await expect(status).toContainText("Last confirmed");
  await expect(status).toContainText("Ready to install");
  await expect(status).toContainText(target);
  await expect(status).toContainText("Checked on QA");
  await expect(status).toContainText(/\d{4}-\d{2}-\d{2}T/);
  response = {phase: "withdrawn"};
  unavailable = false;
  await refresh.click();
  await expect(status).toContainText("withdrew");
  await expect(status).not.toContainText(target);
  await expect(install).toBeHidden();
});

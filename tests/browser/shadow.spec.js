import {beginDraft} from "./research-fixtures.js";
import {test, expect} from "@playwright/test";

test("saved revision opens one Shadow run with matching controls and export", {tag:"@public-provider"}, async ({page}) => {
  const name = "Shadow QA " + Date.now();
  await page.goto("/");
  await page.locator(".leader-table .trader-link").first().click({timeout:30000});
  await beginDraft(page);
  await page.getByLabel("Draft name").fill(name);
  await page.getByLabel("Budget (USD)").fill("52.75");
  await page.getByLabel("Per entry (USD)").fill("3.25");
  await page.getByRole("button",{name:"Save draft",exact:true}).click();
  await expect(page.locator("#feedback")).toContainText("Draft saved.");
  const activate = async () => {
    await page.goto("/saved");
    await page.getByRole("article").filter({hasText:name})
      .getByRole("button",{name:"Edit",exact:true}).click();
    await page.getByRole("button",{name:"Start Shadow"}).click();
    await expect(page.locator("#run-evidence h3")).toHaveText(name);
    return page.getByRole("link",{name:"Download evidence"}).getAttribute("href");
  };
  const path = await activate();
  expect(await activate()).toBe(path);
  const evidence = async () => {
    const response = await page.request.get(path);
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const snapshot = await evidence();
  expect(snapshot.config.source).toBe("public");
  expect(snapshot.config.budget).toBe("52.75");
  expect(snapshot.config.entry).toBe("3.25");
  expect(snapshot.spendable_usd).toBe("52.75");
  expect(snapshot.state.supervised).toBe(false);
  await expect(page.getByRole("button",{name:"Pause new entries"})).toHaveAccessibleDescription(/cancels any approved unsent simulated buy and releases its reserved cash/);
  await page.getByRole("button",{name:"Pause new entries"}).click();
  await expect(page.getByRole("button",{name:"Resume new entries"})).toBeVisible();
  expect((await evidence()).state.paused).toBe(true);
  await expect(page.getByRole("button",{name:"Resume new entries"})).toHaveAccessibleDescription(/only new public activity can trigger an entry/);
  await page.getByRole("button",{name:"Resume new entries"}).click();
  await expect(page.getByRole("button",{name:"Pause new entries"})).toBeVisible();
  expect((await evidence()).state.paused).toBe(false);
  await page.getByRole("button",{name:"Pause new entries"}).click();
  await expect(page.getByRole("button",{name:"Resume new entries"})).toBeVisible();
  expect((await evidence()).journal.map(row=>row.kind)).toEqual(["activated","pause","resume","pause"]);
});

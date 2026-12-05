import {test, expect} from "@playwright/test";

test("the installed client accepts a populated server workspace", async ({page}) => {
  const receipt = page.waitForResponse(response => new URL(response.url()).pathname === "/api/workspace");
  await page.goto("/saved");
  const response = await receipt;
  expect(response.status()).toBe(200);
  const workspace = await response.json();
  expect(workspace.selections.length).toBeGreaterThan(0);
  expect(workspace.drafts.length).toBeGreaterThan(0);
  // This control is enabled only after the generated ResearchWorkspace validator accepts the actual receipt.
  await expect(page.getByRole("combobox", {name:"Appearance"})).toBeEnabled();
});

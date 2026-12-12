import {test,expect} from "@playwright/test";
import {bookmark,preferences,beginDraft} from "./research-fixtures.js";
import AxeBuilder from "@axe-core/playwright";
import {geometry,retainFailure} from "./failure-geometry.js";
import {verifyOrigin} from "./verify-target.js";

async function expectFit(page) {
  const {boxes}=await geometry(page,"builder");
  expect(boxes["#editor"]).toBeDefined();
  for (const [selector,box] of Object.entries(boxes))
    expect(box.overflow,selector+" horizontal overflow").toBe(0);
}

async function resizeDraft(page,width,budget) {
  await page.setViewportSize({width,height:900});
  await expectFit(page);
  await expect(budget).toHaveValue("85.50");
}

const outageTitle="preview outage retains the verified rules, identity and draft inputs";
test.afterEach(async ({page},info) => {
  if (info.title.startsWith(outageTitle)) await retainFailure(page,info,"builder");
});

for (const width of [1366,390,320]) {
  test(width===1366 ? outageTitle : outageTitle+" at "+width+"px",async ({page,baseURL},info)=>{
    const address="0x"+"7".repeat(40);
    let outage=false;
    const unexpected=[];
    await page.setViewportSize({width,height:900});
    await page.route("**/*",route=>{
      const request=route.request(), url=new URL(request.url());
      if (url.origin===new URL(baseURL).origin) {
        if (url.pathname==="/api/workspace" && request.method()==="GET")
          return route.fulfill({json:{period:"week",revision:1,preferences,selections:[bookmark(address,"Selected trader")],drafts:[]}});
        if (url.pathname==="/api/preview" && request.method()==="POST")
          return outage ? route.fulfill({status:503,json:{error:"Preview service unavailable."}}) :
            route.fulfill({json:{preview:"Verified rules for "+request.postDataJSON().budget_usd+" USD."}});
        if (!url.pathname.startsWith("/api/") && request.method()==="GET") return route.fallback();
      }
      unexpected.push(request.method());
      return route.abort();
    });
    await verifyOrigin(baseURL);
    await page.goto("/saved");
    const origin=page.getByRole("button",{name:"Build draft"});
    const budget=page.getByLabel("Budget (USD)");
    const save=page.getByRole("button",{name:"Save draft",exact:true});
    const preview=page.locator("#preview");
    await origin.focus();await page.keyboard.press("Enter");
    await expect(page.getByRole("heading",{name:"Strategy builder"})).toBeFocused();
    await expect(preview).toContainText("100.00 USD");
    outage=true;
    await budget.fill("85.50");
    await expect(preview).toContainText("Previous preview");
    await expect(preview).toContainText("100.00 USD");
    await expect(preview).toContainText("Preview service unavailable.");
    await expect(budget).toHaveValue("85.50");
    await expect(budget).toBeFocused();
    await expect(save).toBeDisabled();
    await expect(page.getByRole("button",{name:"Start Shadow"})).toHaveCount(0);
    await expectFit(page);
    expect((await new AxeBuilder({page}).include("#editor").analyze()).violations).toEqual([]);
    await page.locator("#editor").screenshot({path:info.outputPath("outage-"+width+".png")});
    if (width===1366) {
      for (const resized of [390,320,1366]) {
        await resizeDraft(page,resized,budget);
        await expect(save).toBeDisabled();
      }
    }
    outage=false;
    const retry=page.getByRole("button",{name:"Retry preview"});
    await retry.focus();await expect(retry).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator(".preview-sheet")).toContainText("85.50 USD");
    await expect(budget).toHaveValue("85.50");
    await expect(save).toBeEnabled();
    await expect(retry).toHaveCount(0);
    await page.getByText("Full strategy rules",{exact:true}).click();
    await expect(page.locator(".rule-transcript p")).toHaveText("Verified rules for 85.50 USD.");
    await expect(page.locator("#editor")).toContainText(address);
    await expectFit(page);
    if (width===1366) await resizeDraft(page,390,budget);
    await page.getByRole("button",{name:"Close editor"}).click();
    const discard=page.getByRole("dialog",{name:"Discard draft changes?"});
    await expect(discard.getByRole("button",{name:"Keep editing"})).toBeFocused();
    await discard.getByRole("button",{name:"Discard changes"}).click();
    await expect(origin).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(budget).toHaveValue("100.00");
    await expect(preview).toContainText("100.00 USD");
    expect(unexpected).toEqual([]);
  });
}

test("saved selection leads to a sale-exit revision, independent copy and Shadow run",
  {tag:"@public-provider"},async ({page,request},info)=>{
  const name="Sale exit QA "+Date.now();
  await page.goto("/");
  await page.locator(".leader-table .trader-link").first().click({timeout:30000});
  await beginDraft(page);
  await page.getByLabel("Draft name").fill(name);
  await page.getByLabel("Budget (USD)").fill("84.50");
  await page.getByLabel("Per entry (USD)").fill("4.25");
  await page.getByLabel("Exit rule").selectOption("exit_on_later_sale");
  const preview=page.locator("#preview");
  await expect(preview).toContainText("Partial fills");
  await expect(preview).toContainText("$84.50");
  const save=page.getByRole("button",{name:"Save draft",exact:true});
  await save.click();
  await expect(page.locator("#feedback")).toContainText("Draft saved.");
  await page.goto("/saved");
  const saved=page.getByRole("article").filter({has:page.getByText(name,{exact:true})});
  await saved.getByRole("button",{name:"Duplicate"}).click();
  await expect(page.getByLabel("Exit rule")).toHaveValue("exit_on_later_sale");
  await expect(page.getByLabel("Draft name")).toHaveValue(name+" copy");
  await page.getByLabel("Exit rule").selectOption("hold_to_resolution");
  await save.click();
  await expect(page.locator("#feedback")).toContainText("Draft saved.");
  const workspace=await (await request.get("/api/workspace")).json();
  const original=workspace.drafts.find(d=>d.name===name);
  const copy=workspace.drafts.find(d=>d.name===name+" copy");
  expect([original.policy,copy.policy]).toEqual(["exit_on_later_sale","hold_to_resolution"]);
  expect(original.id).not.toBe(copy.id);
  await page.getByRole("button",{name:"Close editor"}).click();
  await saved.getByRole("button",{name:"Edit"}).click();
  await expect(page.getByLabel("Exit rule")).toHaveValue("exit_on_later_sale");
  await expect(preview).toContainText("Partial fills");
  for (const width of [1366,390]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect((await new AxeBuilder({page}).include("#editor").analyze()).violations).toEqual([]);
    await page.locator("#editor").screenshot({path:info.outputPath("saved-sale-exit-"+width+".png")});
  }
  await page.locator("#editor").getByRole("button",{name:"Start Shadow"}).click();
  await expect(page.locator("#run-evidence h3")).toHaveText(name);
  await expect(page.locator("#run-evidence")).toContainText("Exit on a later observed sale");
  const evidence=await (await request.get(await page.getByRole("link",{name:"Download evidence"}).getAttribute("href"))).json();
  expect(evidence.config).toMatchObject({budget:"84.50",entry:"4.25",policy:"exit_on_later_sale",draft:{id:original.id,revision:1}});
  expect(evidence.state.supervised).toBe(false);
  await info.attach("saved-run-reconciliation",{body:JSON.stringify({name,original:original.id,copy:copy.id,
    revision:original.revision,policy:evidence.config.policy,supervised:evidence.state.supervised,run:evidence.run}),
    contentType:"application/json"});
});
test("an unsupported saved policy and a mismatched save receipt cannot start Shadow",async ({page})=>{
  const address="0x"+"7".repeat(40);
  const draft={id:"10000000-0000-4000-8000-000000000077",revision:1,address,name:"Original",
    budget_usd:"50.00",entry_usd:"5.00",policy:7,preview:"Original rules"};
  const activations=[];
  await page.route("**/api/workspace",r=>r.fulfill({json:{period:"week",revision:1,preferences,selections:[bookmark(address,"Trader")],drafts:[draft]}}));
  await page.route("**/api/preview",r=>r.fulfill({json:{preview:"Sale exit rules"}}));
  await page.route("**/api/draft",r=>r.fulfill({json:{...r.request().postDataJSON(),revision:1,policy:"hold_to_resolution",preview:"Hold"}}));
  await page.route("**/api/activate",r=>{activations.push(r.request().postDataJSON());return r.fulfill({json:{}})});
  await page.goto("/saved");
  await expect(page.getByRole("alert")).toContainText("incomplete");
  await expect(page.getByRole("button",{name:"Start Shadow"})).toHaveCount(0);
  await page.unroute("**/api/workspace");
  await page.route("**/api/workspace",r=>r.fulfill({json:{period:"week",revision:1,preferences,selections:[bookmark(address,"Trader")],drafts:[]}}));
  await page.getByRole("button",{name:"Retry",exact:true}).click();
  await page.getByRole("button",{name:"Build draft"}).click();
  await page.getByLabel("Exit rule").selectOption("exit_on_later_sale");
  await page.getByRole("button",{name:"Save draft",exact:true}).click();
  await expect(page.getByRole("alert")).toContainText("Could not verify the saved revision.");
  await expect(page.locator("#editor").getByRole("button",{name:"Start Shadow"})).toHaveCount(0);
  await expect(page.getByLabel("Exit rule")).toHaveValue("exit_on_later_sale");
  await page.getByRole("button",{name:"Refresh saved workspace"}).click();
  await expect(page.locator("#feedback")).toContainText("Saved workspace refreshed.");
  expect(activations).toEqual([]);
});

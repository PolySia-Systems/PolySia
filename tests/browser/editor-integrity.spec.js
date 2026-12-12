import {test, expect} from "@playwright/test";

import {preferences,boardPage} from "./research-fixtures.js";
const wallet = "0x" + "1".repeat(40);
const initial = ["A", "B"].map((name,index)=>({
  id: "00000000-0000-4000-8000-00000000000" + index, name, address:wallet,
  revision:1, budget_usd:"50.00", entry_usd:"5.00", policy:"hold_to_resolution", preview:name
}));

test.beforeEach(async({page,baseURL})=>{
  await page.route("**/*",route=>{
    const url=new URL(route.request().url());
    if(url.origin!==new URL(baseURL).origin || url.pathname.startsWith("/api/"))
      throw new Error("Unexpected editor request: "+route.request().method()+" "+url.pathname);
    return route.fallback();
  });
});

test("late save for draft A does not alter draft B",async ({page})=>{
  const sent = [];
  let release, arrive;
  const pending = new Promise(resolve=>{release=resolve;});
  const started = new Promise(resolve=>{arrive=resolve;});
  await page.route("/api/**",async route=>{
    const op=route.request().method()+" "+new URL(route.request().url()).pathname;
    let payload;
    if(op==="GET /api/workspace") payload={preferences,revision:0,period:"week",selections:[],drafts:initial};
    else if(op==="POST /api/preview") payload={preview:route.request().postDataJSON().name};
    else if(op==="POST /api/draft") {
      const body=route.request().postDataJSON(); sent.push(body);
      if(sent.length===1){arrive(); await pending;}
      payload={...body,revision:body.revision+1,preview:body.name};
    } else return route.fallback();
    await route.fulfill({json:payload});
  });
  await page.goto("/saved");
  const editDraft=name=>page.getByRole("article",{name,exact:true}).getByRole("button",{name:"Edit",exact:true});
  await editDraft("A").click();
  await page.getByRole("button",{name:"Save draft",exact:true}).click();
  await started;
  await page.getByRole("button",{name:"Close editor"}).click();
  const confirm=page.getByRole("dialog",{name:"Leave while the result is unconfirmed?"});
  await expect(confirm.getByRole("button",{name:"Keep editing"})).toBeFocused();
  await confirm.getByRole("button",{name:"Leave editor"}).click();
  await editDraft("B").click();
  await expect(page.getByLabel("Draft name")).toHaveValue("B");
  const response=page.waitForResponse(resp=>resp.url().endsWith("/api/draft"));
  release(); await response;
  await expect(page.getByLabel("Draft name")).toHaveValue("B");
  await expect(page.locator("#feedback")).toContainText("“A”, revision 2");
  await page.getByRole("button",{name:"Save draft",exact:true}).click();
  await expect.poll(()=>sent.length).toBe(2);
  expect(sent.map(d=>[d.id,d.revision,d.name])).toEqual(initial.map(d=>[d.id,d.revision,d.name]));
});

test("expired cursor can return to page one without changing the period",async ({page})=>{
  let firstPages=0;
  await page.route("/api/workspace",route=>route.fulfill({json:{preferences,period:"month",revision:1,selections:[],drafts:[]}}));
  await page.route("/api/explore-board?*",async route=>{
    const params=new URL(route.request().url()).searchParams;
    if(params.get("cursor")) return route.fulfill({status:409,json:{error:"Cursor expired."}});
    firstPages++;
    await route.fulfill({json:boardPage(params.get("period"),[{address:wallet,name:"Sample",rank:1,pnl:"2",volume:"4"}],"expired")});
  });
  await page.goto("/");
  await page.setViewportSize({width:375,height:812});
  const targets = [page.getByRole("link",{name:/^Sample/}), page.getByLabel("Period"),
    page.getByRole("link",{name:"Saved workspace",exact:true}), page.getByRole("button",{name:"Load more"})];
  for (const target of targets) {
    await expect(target).toBeVisible();
    const box = await target.boundingBox();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await page.setViewportSize({width:320,height:780});
  const header = await page.locator(".board-filters").boundingBox();
  const period = await page.getByLabel("Period").boundingBox();
  expect(period.x).toBeGreaterThanOrEqual(header.x);
  expect(period.x + period.width).toBeLessThanOrEqual(header.x + header.width);
  await page.getByRole("button",{name:"Load more"}).click();
  await page.getByRole("button",{name:"Reload first page"}).click();
  await expect.poll(()=>firstPages).toBe(2);
  await expect(page.getByRole("combobox",{name:"Period",exact:true})).toHaveValue("month");
});

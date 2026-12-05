import {test, expect} from "@playwright/test";
import {readFile,readdir} from "node:fs/promises";
import path from "node:path";
const base="http://127.0.0.1:14732",root=path.resolve(import.meta.dirname,"../..");
const names=["North Quay","River Ledger","CoffeeDespiser","Westlake Market Observer","Meridian","Field Notes","Public Market Desk","Harbour Line"];
const rows=names.map((name,i)=>({name,address:"0x"+(i+1).toString(16).repeat(40),rank:i===2 ? 2 : i+1,pnl:["18392.20","9745.51","1974378.4921179006","3199.85","825.14","0.00","-192.68","-0.75"][i],volume:["83001.00","52134.08","259193.07188199993","17501.06","9328.25","307.45","8178.83","2290.00"][i]}));
const stamp={observed_at:"2026-12-01T10:42:00Z",source:"Synthetic public board",stale:false};
const definitions={pnl:{id:"period-net",unit:"USDC",meaning:"Change in marked equity after net flows over the selected period."},volume:{id:"shares",unit:"shares",meaning:"Reported trading volume across the selected board."}};
const general={...stamp,family:"predictions",period:"week",sort:"pnl",definitions,provider_at:null,total:null,coverage:"Overall includes Combos. Shadow follows eligible binary Predictions buys."};
async function fixture(page,appearance) {
  const dist=path.join(root,"frontend/dist"),assets=await readdir(dist);
  const css=assets.find(v=>/^workspace-.*\.css$/.test(v)),entry=assets.find(v=>/^workspace-.*\.js$/.test(v));
  const workspace={revision:1,period:"week",preferences:{appearance,budget_usd:"17.23",entry_usd:"3.27",policy:"exit_on_later_sale",time_zone:"UTC"},selections:[],drafts:[]};
  const state={fail:false,partial:false,writes:[]};
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url()),p=url.pathname;
    if(url.origin!==base) throw new Error("Uncontrolled request "+url.origin);
    if(["/","/trader","/saved"].includes(p)) {
      const template=await readFile(path.join(root,"polysia/workspace_app.html"),"utf8");
      return route.fulfill({contentType:"text/html",body:template.replaceAll("{{MOUNT}}","research").replaceAll("{{TITLE}}","Research").replace("{{ASSETS}}",'<script src="/assets/appearance.js"></script><link rel="stylesheet" href="/ui/'+css+'"><script type="module" src="/ui/'+entry+'"></script>')});
    }
    if(p.startsWith("/ui/") || p.startsWith("/assets/")){
      const name=path.basename(p), dir=p.startsWith("/ui/")?dist:path.join(root,"polysia/static");
      return route.fulfill({body:await readFile(path.join(dir,name)),contentType:({js:"text/javascript",svg:"image/svg+xml",woff2:"font/woff2",css:"text/css"})[name.split(".").at(-1)]});
    }
    const api=p.slice(5), address=url.searchParams.get("address")??rows[0].address;
    if(api==="workspace") return route.fulfill({json:workspace});
    if(api==="settings"){const b=route.request().postDataJSON();Object.assign(workspace.preferences,b.preferences);workspace.revision++;return route.fulfill({json:{period:workspace.period,revision:workspace.revision,preferences:workspace.preferences}})}
    if(api==="explore-board" && state.fail) return route.fulfill({status:503,json:{error:"Rankings are temporarily unavailable."}});
    if(api==="explore-board") return route.fulfill({json:{...general,category:url.searchParams.get("category")??"overall",rows,next_cursor:null,stale:state.partial}});
    if(api==="explore-wallet") return route.fulfill({json:{...general,category:url.searchParams.get("category")??"overall",address,rows:rows.filter(r=>r.address===address),observation_id:"a".repeat(64),stale:state.partial}});
    if(api==="explore-detail"){const panel=url.searchParams.get("panel");return route.fulfill({json:{...stamp,source:"Synthetic PnL series",family:"predictions",address,panel,rows:panel==="history" ? ["82.11","90.50","73.27",null,"85.22","102.64","96.00"].map((value,i)=>({label:"Public PnL",at:"2026-11-"+(20+i)+"T12:00:00Z",value,unit:"USDC",market:null,action:null})):[],coverage:"Daily observations · USDC",reason:null,next_cursor:null}})}
    if(api==="research-shortlist") {
      const {addresses,budget_usd,entry_usd,policy}=route.request().postDataJSON();state.writes.push(api);
      return route.fulfill({json:{budget_usd,entry_usd,policy,universe:"Only the explicitly selected Predictions wallets.",considered:addresses.length,eligible:0,excluded:0,unknown:addresses.length,results:addresses.map(address=>({address,status:"insufficient_evidence",reason:"The sampled quote has expired.",sample:null}))}});
    }
    if(api==="selection-edit") {
      const b=route.request().postDataJSON();const s=workspace.selections.find(s=>s.address===b.address && s.family===b.family);Object.assign(s,b,{revision:b.revision+1});
      return route.fulfill({json:{address:s.address,family:s.family,name:s.name,visible:s.visible,revision:s.revision}});
    }
    if(api==="selection"){const b=route.request().postDataJSON();state.writes.push(api);const r=rows.find(v=>v.address===b.address);const saved={address:r.address,name:r.name,revision:1,visible:true,family:"predictions"};workspace.selections.push({...saved,label:"",note:"",evidence:{...stamp,...r,period:"week"},saved_at:stamp.observed_at});return route.fulfill({json:saved})}
    if(api==="preview") return route.fulfill({json:{preview:"Fixture policy preview. Total simulated budget 17.23 USD, per-entry allowance 3.27 USD."}});
    if(api==="draft"){const b=route.request().postDataJSON();state.writes.push(api);const d={...b,revision:1,preview:"Fixture preview"};workspace.drafts.push(d);return route.fulfill({json:d})}
    throw new Error("Unhandled fixture request "+api);
  });return state;
}
for(const theme of ["dark","light"]) for(const [screen,width,height] of [["wide",1440,900],["narrow",375,812]]) {
  test("reference "+theme+" "+screen+" research to exact Builder",async({page},info)=>{
    await page.setViewportSize({width,height});const state=await fixture(page,theme);
    const errors=[];page.on("pageerror",e=>errors.push(e.message));
    const started=Date.now();await page.goto(base+"/");await expect(page.getByRole("checkbox")).toHaveCount(8);
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
    await expect(page.getByRole("row").filter({hasText:"Harbour Line"})).toContainText("-0.75");
    const dimensions=await page.evaluate(()=>({body:document.documentElement.scrollWidth,viewport:innerWidth}));
    expect(dimensions.body).toBeLessThanOrEqual(dimensions.viewport);
    console.log("fixture first ranking",theme,screen,Date.now()-started,"ms");
    await page.screenshot({path:info.outputPath("discovery.png"),fullPage:true});
    await page.getByRole("checkbox",{name:"Compare North Quay"}).check();
    await page.getByRole("link",{name:/^North Quay 0x/}).click();
    await expect(page.getByRole("heading",{name:"North Quay",exact:true})).toBeVisible();
    await expect(page.locator(".recharts-surface").first()).toBeVisible();
    await page.screenshot({path:info.outputPath("profile.png"),fullPage:true});
    await expect(page.locator(".metric-strip")).toHaveScreenshot("standing-"+theme+"-"+screen+".png",{animations:"disabled",maxDiffPixelRatio:0.008});
    await page.getByRole("button",{name:"Save trader",exact:true}).click();
    await page.getByRole("button",{name:"Open Strategy Builder"}).click();
    await expect(page.getByLabel("Budget (USD)",{exact:true})).toHaveValue("17.23");
    await expect(page.getByLabel("Per entry (USD)")).toHaveValue("3.27");await expect(page.getByLabel("Exit rule")).toHaveValue("exit_on_later_sale");
    await page.getByRole("button",{name:"Save draft",exact:true}).click();
    await expect(page.getByRole("button",{name:"Start Shadow"})).toBeEnabled();
    expect(state.writes).toEqual(["selection","draft"]);expect(errors).toEqual([]);
  });
}
test("failed ranking recovers; retained scope and appearance survive direct navigation",async({page})=>{
  const state=await fixture(page,"system");state.fail=true;
  await page.emulateMedia({colorScheme:"dark"});await page.goto(base+"/");
  const notice=page.getByRole("alert");
  await expect(notice).toContainText("temporarily unavailable");
  await expect(notice).toHaveScreenshot("ranking-unavailable-dark.png",{animations:"disabled",maxDiffPixelRatio:0.008});
  state.fail=false;state.partial=true;await page.getByRole("button",{name:"Retry",exact:true}).click();
  await expect(page.getByText("Cached evidence ·",{exact:true})).toBeVisible();
  await page.getByLabel("Appearance").selectOption("light");await expect(page.locator("html")).toHaveAttribute("data-theme","light");
  await page.reload();await expect(page.locator("html")).toHaveAttribute("data-theme","light");
  expect(state.writes).toEqual([]);
});

test("an uncertain shortlist carries entered amounts and policy to a deliberate draft",async({page})=>{
  const state=await fixture(page,"light");await page.goto(base+"/");
  await page.getByText("Check a simulation budget",{exact:true}).click();
  await page.getByLabel("Total simulation budget (USD)").fill("8.75");
  await page.getByLabel("Per-entry allowance (USD)").fill("2.14");
  await page.getByLabel("Holding preference").selectOption("hold_to_resolution");
  await page.getByRole("checkbox",{name:"Compare North Quay"}).check();
  await page.getByRole("button",{name:"Check selected traders"}).click();
  await expect(page.getByRole("heading",{name:"Insufficient evidence"})).toBeVisible();
  await expect(page.getByText("The sampled quote has expired.")).toBeVisible();
  await page.getByRole("button",{name:"Save trader and open same-budget Builder"}).click();
  await expect(page.getByLabel("Budget (USD)",{exact:true})).toHaveValue("8.75");
  await expect(page.getByLabel("Per entry (USD)")).toHaveValue("2.14");
  await expect(page.getByLabel("Exit rule")).toHaveValue("hold_to_resolution");
  expect(state.writes).toEqual(["research-shortlist","selection"]);
  await page.getByRole("button",{name:"Save draft",exact:true}).click();
  await expect(page.getByRole("button",{name:"Start Shadow"})).toBeEnabled();
  await page.goto(base+"/saved");await page.getByRole("link",{name:"North Quay",exact:true}).click();
  await page.getByText("Saved observation and notes",{exact:true}).click();
  await page.getByLabel("Bookmark label").fill("My research");
  await page.getByLabel("Research notes").fill("Review after the next public observation.");
  await page.getByRole("button",{name:"Save notes"}).click();
  await expect(page.getByText("Bookmark saved.",{exact:true})).toBeVisible();
  await page.getByRole("link",{name:"Back to saved workspace"}).click();
  await expect(page.getByRole("link",{name:"My research",exact:true})).toBeVisible();
});

test("unavailable chart chunk preserves exact values and save",async({page})=>{
  const state=await fixture(page,"dark");
  await page.route("**/ui/chunk-*.js",route=>route.abort("failed"));
  await page.goto(base+"/trader?address="+rows[0].address);
  await expect(page.getByText("Chart unavailable.",{exact:false})).toBeVisible();
  await page.getByText("Exact observations (7)").click();
  await expect(page.getByRole("cell",{name:"82.11 USDC",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Save trader",exact:true}).click();
  await expect(page.getByRole("button",{name:"Open Strategy Builder"})).toBeVisible();
  expect(state.writes).toEqual(["selection"]);
});

for (const theme of ["light", "dark"]) for (const width of [320, 390]) {
  test("ranking identity stays legible at "+width+" in "+theme, async ({page}) => {
    await page.setViewportSize({width, height: 844});
    await fixture(page, theme);
    await page.goto(base+"/");
    const link = page.getByRole("link", {name: /^CoffeeDespiser 0x/});
    await expect(link).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const dimensions = await link.evaluate(anchor => {
      const lines = node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return new Set(Array.from(range.getClientRects(), rect => rect.top)).size;
      };
      return {name: lines(anchor.firstChild), address: lines(anchor.querySelector("small")),
        pageWidth: document.documentElement.scrollWidth};
    });
    expect(dimensions).toEqual({name: 1, address: 1, pageWidth: width});
    await page.getByRole("checkbox", {name: "Compare CoffeeDespiser"}).check();
    await expect(page.getByRole("checkbox", {name: "Compare CoffeeDespiser"})).toBeChecked();
  });
}

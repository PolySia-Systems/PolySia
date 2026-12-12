import {test, expect} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {forwardRecoveryReport} from "./research-fixtures.js";
import {readFile,readdir,writeFile} from "node:fs/promises";
import path from "node:path";
import {retainFailure} from "./failure-geometry.js";

test.afterEach(async ({page},info) => retainFailure(page,info,"research"));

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
  const state={fail:false,partial:false,writes:[],requests:[],workspace,loseDraftReply:false};
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url()),p=url.pathname;
    if(url.origin!==base) throw new Error("Uncontrolled request "+url.origin);
    if(["/","/trader","/saved","/joint-shadow"].includes(p)) {
      const template=await readFile(path.join(root,"polysia/workspace_app.html"),"utf8");
      const mount=p==="/joint-shadow" ? "joint-forward" : "research";
      return route.fulfill({contentType:"text/html",body:template.replaceAll("{{MOUNT}}",mount).replaceAll("{{TITLE}}","Research").replace("{{ASSETS}}",'<script src="/assets/appearance.js"></script><link rel="stylesheet" href="/ui/'+css+'"><script type="module" src="/ui/'+entry+'"></script>')});
    }
    if(p.startsWith("/ui/") || p.startsWith("/assets/")){
      const name=path.basename(p), dir=p.startsWith("/ui/")?dist:path.join(root,"polysia/static");
      return route.fulfill({body:await readFile(path.join(dir,name)),contentType:({js:"text/javascript",svg:"image/svg+xml",woff2:"font/woff2",png:"image/png",css:"text/css"})[name.split(".").at(-1)]});
    }
    state.requests.push([route.request().method(),p,url.search]);
    const api=p.slice(5), address=url.searchParams.get("address")??rows[0].address;
    if(api==="workspace") return route.fulfill({json:workspace});
    if(api==="joint-report") return route.fulfill({json:state.forward});
    if(api==="settings"){const b=route.request().postDataJSON();Object.assign(workspace.preferences,b.preferences);workspace.revision++;return route.fulfill({json:{period:workspace.period,revision:workspace.revision,preferences:workspace.preferences}})}
    if(api==="explore-board" && state.fail) return route.fulfill({status:503,json:{error:"Rankings are temporarily unavailable."}});
    if(api==="explore-board") {
      const {category="overall",period="week",sort="pnl"}=Object.fromEntries(url.searchParams);
      if (state.delayBoard && category==="sports") await state.delayBoard;
      return route.fulfill({json:{...general,category,period,sort,
        rows:category==="esports" ? [] : state.nullPnL ? rows.map(row=>({...row,pnl:null})) : rows,next_cursor:null,stale:state.partial}});
    }
    if(api==="explore-wallet") return route.fulfill({json:{...general,family:url.searchParams.get("family")??"predictions",category:url.searchParams.get("category")??"overall",address,rows:rows.filter(r=>r.address===address),observation_id:"a".repeat(64),stale:state.partial}});
    if(api==="explore-detail"){const panel=url.searchParams.get("panel");return route.fulfill({json:{...stamp,source:"Synthetic PnL series",family:"predictions",address,panel,rows:panel==="history" ? ["82.11","90.50","73.27",null,"85.22","102.64","96.00"].map((value,i)=>({label:"Public PnL",at:"2026-11-"+(20+i)+"T12:00:00Z",value,unit:"USDC",market:null,action:null})):[],coverage:"Daily observations · USDC",reason:null,next_cursor:null}})}
    if(api==="research-shortlist") {
      const {addresses,budget_usd,entry_usd,policy}=route.request().postDataJSON();state.writes.push(api);
      return route.fulfill({json:{budget_usd,entry_usd,policy,universe:"Only the explicitly selected Predictions wallets.",considered:addresses.length,eligible:0,excluded:0,unknown:addresses.length,results:addresses.map(address=>({address,status:"insufficient_evidence",reason:"The sampled quote has expired.",sample:null}))}});
    }
    if(api==="selection-edit") {
      const b=route.request().postDataJSON();const s=workspace.selections.find(s=>s.address===b.address && s.family===b.family);if(s.revision!==b.revision) return route.fulfill({status:409,json:{error:"This saved selection changed. Reload the workspace."}});
      Object.assign(s,b,{revision:b.revision+1});
      return route.fulfill({json:{address:s.address,family:s.family,name:s.name,visible:s.visible,revision:s.revision}});
    }
    if(api==="selection"){const b=route.request().postDataJSON();state.writes.push(api);const r=rows.find(v=>v.address===b.address);const saved={address:r.address,name:r.name,revision:1,visible:true,family:"predictions"};workspace.selections.push({...saved,label:"",note:"",evidence:{...stamp,...r,period:"week"},saved_at:stamp.observed_at});return route.fulfill({json:saved})}
    if(api==="preview") {
      if(state.failPreview) return route.fulfill({status:503,json:{error:"Preview unavailable."}});
      const {address,budget_usd,entry_usd}=route.request().postDataJSON();
      return route.fulfill({json:{preview:"Fixture policy preview. Total simulated budget "+budget_usd+" USD, per-entry allowance "+entry_usd+" USD. Selected wallet "+address+"."}});
    }
    if(api==="draft") {
      const submitted=route.request().postDataJSON();state.writes.push(api);
      if(state.beforeDraftReply) await state.beforeDraftReply;
      const previous=workspace.drafts.find(item=>item.id===submitted.id);
      if ((previous?.revision??0)!==submitted.revision) {
        return route.fulfill({status:409,json:{error:"Draft revision changed. Check Saved workspace."}});
      }
      const saved={...submitted,revision:submitted.revision+1,preview:"Verified fixture revision for "+submitted.budget_usd+" USD."};
      if (!state.dropDraftWrite) workspace.drafts=[...workspace.drafts.filter(item=>item.id!==saved.id),saved];
      return state.loseDraftReply ? route.abort("connectionreset") : route.fulfill({json:saved});
    }
    throw new Error("Unhandled fixture request "+api);
  });return state;
}
async function capture(page,info,name) {
  await page.screenshot({path:info.outputPath(name+".png"),fullPage:true});
  if (process.env.POLYSIA_EXPERIENCE_EVIDENCE) {
    await writeFile(info.outputPath(name+".html"),await page.content());
  }
}
function contrastRatio(...colors) {
  const luminosity=css=>css.match(/\d+/g).slice(0,3).map(Number)
    .map(value=>value/255).map(value=>value<=.04045 ? value/12.92 : ((value+.055)/1.055)**2.4)
    .reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0);
  const levels=colors.map(luminosity).sort((a,b)=>a-b);
  return (levels[1]+.05)/(levels[0]+.05);
}
for(const theme of ["dark","light"]) for(const [screen,width,height] of [["wide",1440,900],["narrow",375,812]]) {
  test("reference "+theme+" "+screen+" research to exact Builder",async({page},info)=>{
    await page.setViewportSize({width,height});const state=await fixture(page,theme);
    await page.emulateMedia({colorScheme:theme==="dark" ? "light" : "dark",reducedMotion:"reduce"});
    const errors=[];page.on("pageerror",e=>errors.push(e.message));
    const started=Date.now();await page.goto(base+"/");await expect(page.getByRole("checkbox")).toHaveCount(8);
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
    await expect(page.locator(".workspace-brand img:visible")).toBeVisible();
    expect(await page.locator(".workspace-brand img").evaluateAll(images=>images.every(img=>img.complete && !!img.naturalWidth))).toBe(true);
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href","/assets/favicon-32.png");
    await expect(page.getByRole("row").filter({hasText:"Harbour Line"})).toContainText("-0.75");
    const dimensions=await page.evaluate(()=>({body:document.documentElement.scrollWidth,viewport:innerWidth}));
    expect(dimensions.body).toBeLessThanOrEqual(dimensions.viewport);
    console.log("fixture first ranking",theme,screen,Date.now()-started,"ms");
    if(screen==="wide"){
      const tracks=page.locator(".leader-table .rank-track");
      const widths=await tracks.evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect().width));
      expect(widths.length).toBe(rows.length);
      expect(Math.max(...widths)-Math.min(...widths)).toBeLessThan(1);
      const negative=page.locator(".leader-table .rank-fill[data-sign=loss]").first();
      expect(await negative.evaluate(el=>el.getBoundingClientRect().left<=el.previousElementSibling.getBoundingClientRect().left)).toBe(true);
    }
    await expect(page.locator(".leader-table")).toHaveScreenshot("standing-"+theme+"-"+screen+".png");
    await capture(page,info,"discovery");
    await page.getByRole("checkbox",{name:"Compare North Quay"}).check();
    await page.getByRole("checkbox",{name:"Compare CoffeeDespiser"}).check();
    const compare=page.getByRole("region",{name:"Compare traders"});
    await expect(compare.locator(".comparison-row")).toHaveCount(2);
    await expect(compare.locator(".comparison-row").nth(1)).toContainText("1,974,378.4921179006");
    await expect(compare.locator(".comparison-row").nth(1)).toContainText("259,193.07188199993");
    await expect(compare.locator(".comparison-row").nth(1)).toContainText("Synthetic public board");
    await expect(compare.locator(".comparison-mark")).toHaveCount(2);
    expect(await compare.locator(".comparison-fill").first().evaluate(el=>el.getBoundingClientRect().height<=el.parentElement.getBoundingClientRect().height)).toBe(true);
    await expect(compare.locator(".plot-scale")).toContainText("0 to 1,974,378.4921179006 USDC");
    await capture(page,info,"comparison");
    await page.getByRole("link",{name:/^North Quay 0x/}).click();
    await expect(page.getByRole("heading",{name:"North Quay",exact:true})).toBeVisible();
    await expect(page.locator(".recharts-surface").first()).toBeVisible();
    await capture(page,info,"profile");
    const metric=page.locator(".metric-strip");
    await expect(metric.getByText("PnL · USDC")).toBeVisible();
    await expect(metric.getByText("+18,392.20")).toBeVisible();
    expect(await metric.locator("dd").first().evaluate(el=>getComputedStyle(el).fontVariantNumeric)).toContain("tabular-nums");
    expect(await page.locator("h1").evaluate(el=>getComputedStyle(el).fontFamily)).toContain("DM Sans");
    expect(await metric.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await page.getByRole("button",{name:"Save trader",exact:true}).click();
    await page.getByRole("button",{name:"Open Strategy Builder"}).click();
    await expect(page.getByLabel("Budget (USD)",{exact:true})).toHaveValue("17.23");
    await expect(page.getByLabel("Per entry (USD)")).toHaveValue("3.27");await expect(page.getByRole("combobox",{name:"Exit rule",exact:true})).toHaveValue("exit_on_later_sale");
    await expect(page.locator("#preview")).toContainText("Fixture policy preview.");
    await capture(page,info,"builder");
    if (screen==="wide") {
      const scan=await new AxeBuilder({page}).include("#editor").withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
      expect(scan.violations.map(({id,nodes})=>[id,nodes.map(n=>n.target)])).toEqual([]);
    }
    await page.getByRole("button",{name:"Save draft",exact:true}).click();
    await expect(page.getByRole("button",{name:"Start Shadow"})).toBeEnabled();
    await expect(page.locator("#editor .builder-notice")).toBeFocused();
    await expect(page.locator("#preview")).toContainText("Verified fixture revision for 17.23 USD.");
    expect(state.requests.filter(([,op])=>op==="/api/preview")).toHaveLength(1);
    expect(state.workspace.drafts).toHaveLength(1);
    expect(state.workspace.drafts[0]).toMatchObject({address:rows[0].address,revision:1,budget_usd:"17.23",entry_usd:"3.27",policy:"exit_on_later_sale"});
    expect(state.writes).toEqual(["selection","draft"]);expect(errors).toEqual([]);
    await page.getByRole("button",{name:"Close editor"}).click();
    await page.getByRole("link",{name:"View saved trader"}).click();
    await expect(page.locator(":focus")).toContainText(rows[0].address);
    await page.getByRole("button",{name:"Edit",exact:true}).click();
    await expect(page.getByLabel("Budget (USD)",{exact:true})).toHaveValue("17.23");
    await expect(page.getByLabel("Per entry (USD)")).toHaveValue("3.27");
    await expect(page.getByRole("combobox",{name:"Exit rule",exact:true})).toHaveValue("exit_on_later_sale");
    await expect(page.locator("#editor")).toContainText("Revision 1");
    if (process.env.POLYSIA_EXPERIENCE_EVIDENCE) {
      await writeFile(info.outputPath("requests.json"),JSON.stringify(state.requests,null,2));
    }
  });
}
test("RTL profile keeps the sign and every digit of a long exact standing together",async({page},info)=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{
    document.addEventListener("readystatechange",()=>{
      document.documentElement.lang="fa-IR";
      document.documentElement.dir="rtl";
    },{once:true});
  });
  await fixture(page,"dark");
  await page.goto(base+"/");
  await page.getByRole("link",{name:/^CoffeeDespiser 0x/}).click();
  const reading=page.locator(".metric-strip [data-sign=gain]");
  await expect(reading).toHaveText("+۱٬۹۷۴٬۳۷۸٫۴۹۲۱۱۷۹۰۰۶");
  await capture(page,info,"rtl-standing");
  const [sign,first,last]=await reading.evaluate(node=>{
    const text=node.firstChild,range=document.createRange();
    return [0,1,text.length-1].map(i=>{
      range.setStart(text,i); range.setEnd(text,i+1);
      const {x,y}=range.getBoundingClientRect();
      return {x,y};
    });
  });
  expect(sign.x).toBeLessThan(first.x);
  expect(last.y).toBe(first.y);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("failed ranking recovers; retained scope and appearance survive direct navigation",async({page},info)=>{
  const state=await fixture(page,"system");state.fail=true;
  await page.emulateMedia({colorScheme:"dark"});await page.goto(base+"/");
  const notice=page.locator(".ranking-panel").getByRole("alert");
  await expect(notice).toContainText("temporarily unavailable");
  await expect(notice).toHaveScreenshot("ranking-unavailable-dark.png");
  await capture(page,info,"ranking-unavailable-dark");
  const contrast=()=>notice.evaluate(el=>[getComputedStyle(el).color,getComputedStyle(el).backgroundColor]);
  expect(contrastRatio(...await contrast())).toBeGreaterThanOrEqual(4.5);
  await notice.evaluate(el=>el.style.color=getComputedStyle(el).backgroundColor);
  expect(contrastRatio(...await contrast())).toBeLessThan(4.5);
  await notice.evaluate(el=>el.style.removeProperty("color"));
  expect(contrastRatio(...await contrast())).toBeGreaterThanOrEqual(4.5);
  await expect(notice.getByRole("button",{name:"Retry",exact:true})).toBeEnabled();
  state.fail=false;state.partial=true;await page.getByRole("button",{name:"Retry",exact:true}).click();
  await expect(page.getByText("Cached evidence ·",{exact:true})).toBeVisible();
  await page.getByLabel("Appearance").selectOption("light");await expect(page.locator("html")).toHaveAttribute("data-theme","light");
  expect(state.requests.filter(([,path])=>path==="/api/workspace")).toHaveLength(1);
  await page.reload();await expect(page.locator("html")).toHaveAttribute("data-theme","light");
  await page.getByLabel("Appearance").selectOption("system");
  await expect(page.locator("html")).toHaveAttribute("data-appearance","system");
  await page.emulateMedia({colorScheme:"light"});
  await expect(page.locator("html")).toHaveAttribute("data-theme","light");
  await page.emulateMedia({colorScheme:"dark"});
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  expect(state.writes).toEqual([]);
});

test("an uncertain shortlist carries entered amounts and policy to a deliberate draft",async({page})=>{
  const state=await fixture(page,"light");await page.goto(base+"/");
  await page.getByText("Check a simulation budget",{exact:true}).click();
  await expect(page.getByRole("button",{name:"Check selected traders"})).toBeDisabled();
  await expect(page.locator(".assessment-identities code")).toHaveCount(0);
  await page.getByLabel("Total simulation budget (USD)").fill("8.75");
  await page.getByLabel("Per-entry allowance (USD)").fill("2.14");
  await page.getByLabel("Simulation exit rule").selectOption("hold_to_resolution");
  await page.getByRole("checkbox",{name:"Compare North Quay"}).check();
  await page.getByRole("button",{name:"Check selected traders"}).click();
  await expect(page.getByRole("heading",{name:"Insufficient evidence"})).toBeVisible();
  await expect(page.getByText("The sampled quote has expired.")).toBeVisible();
  await page.getByRole("button",{name:"Save trader and open same-budget Builder"}).click();
  await expect(page.getByLabel("Budget (USD)",{exact:true})).toHaveValue("8.75");
  await expect(page.getByLabel("Per entry (USD)")).toHaveValue("2.14");
  await expect(page.getByRole("combobox",{name:"Exit rule",exact:true})).toHaveValue("hold_to_resolution");
  expect(state.writes).toEqual(["research-shortlist","selection"]);
  await page.getByRole("button",{name:"Save draft",exact:true}).click();
  await expect(page.getByRole("button",{name:"Start Shadow"})).toBeEnabled();
  await page.getByRole("button",{name:"Close editor"}).click();
  await expect(page.locator("#assessment-"+rows[0].address)).toBeFocused();
  await page.goto(base+"/saved");await page.getByRole("link",{name:"North Quay",exact:true}).click();
  await page.getByText("Saved observation and notes",{exact:true}).click();
  await page.getByLabel("Bookmark label").fill("My research");
  await page.getByLabel("Research notes").fill("Review after the next public observation.");
  await page.getByRole("button",{name:"Save notes"}).click();
  await expect(page.getByText("Bookmark saved.",{exact:true})).toBeVisible();
  await page.getByRole("link",{name:"Back to saved workspace"}).click();
  await expect(page.getByRole("link",{name:"My research",exact:true})).toBeVisible();
});

test("a missing route chunk keeps server recovery usable after an update", async ({page}) => {
  const {id, report} = forwardRecoveryReport();
  const state = await fixture(page, "light");
  state.forward = report;
  await page.route("**/ui/chunk-*.js", route => route.abort());
  await page.goto(base + "/joint-shadow?forward=" + id);
  const recovery = page.getByRole("alert");
  await expect(recovery.getByRole("link", {name:"reload this page"})).toBeVisible();
  await expect(recovery.getByRole("link", {name:"check Operations"})).toHaveAttribute("href", "/operations");
  await page.unroute("**/ui/chunk-*.js");
  await recovery.getByRole("link", {name:"reload this page"}).click();
  await expect(recovery).toHaveCount(0);
  await expect(page.getByRole("heading", {name:"Restored account on hold"})).toBeVisible();
});

test("activity retains its scoped continuation and coverage on each page",async({page})=>{
  await fixture(page,"light");
  const address=rows[0].address, requests=[];
  await page.route("**/api/explore-detail?**",route=>{
    const params=new URL(route.request().url()).searchParams;
    if(params.get("panel")!=="activity") return route.fallback();
    const cursor=params.get("cursor");requests.push(cursor);
    const row={label:"Market",event_kind:"FUTURE_EVENT",value:null,unit:null,at:null,market:null,action:"FUTURE_EVENT"};
    return route.fulfill({json:{...stamp,family:"predictions",address,panel:"activity",coverage:"Public activity.",
      rows:cursor ? [row] : [],next_cursor:cursor ? null : "continue",
      reason:cursor ? "Activity records omitted (1)." : "Activity records omitted (2)."}});
  });
  await page.goto(base+"/trader?address="+address);
  await page.getByRole("button",{name:"Activity",exact:true}).click();
  await expect(page.getByText("Activity records omitted (2).",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"More records"}).click();
  await expect(page.getByText("Page 1 · Activity records omitted (2).")).toBeVisible();
  await expect(page.getByText("Page 2 · Activity records omitted (1).")).toBeVisible();
  await expect(page.getByRole("cell",{name:/FUTURE_EVENT/})).toBeVisible();
  await expect(page.getByRole("button",{name:"More records"})).toHaveCount(0);
  expect(requests).toEqual([null,"continue"]);
});

test("activity age follows attributable events and preserves submillisecond ties",async({page})=>{
  await fixture(page,"dark");
  await page.clock.setFixedTime(new Date("2026-12-01T10:42:00Z"));
  const at="2026-12-01T09:12:00.000005Z", address=rows[0].address;
  const event=(event_kind,at)=>({event_kind,at,label:event_kind,value:null,unit:null,market:null,action:event_kind});
  await page.route("**/api/explore-detail?**",route=>{
    if(new URL(route.request().url()).searchParams.get("panel")!=="activity") return route.fallback();
    return route.fulfill({json:{...stamp,stale:true,family:"predictions",address,panel:"activity",coverage:"Sample",next_cursor:null,
      reason:"Partial coverage",rows:[event("TRADE","2026-12-01T09:12:00.000004Z"),event("SPLIT",at),event("REDEEM",at),
        event("TRADE","2026-12-02T10:00:00Z"),event("REWARD",null)]}});
  });
  await page.goto(base+"/trader?address="+address);
  await page.getByRole("button",{name:"Activity",exact:true}).click();
  const summary=page.getByRole("region",{name:"Latest observed activity"});
  await expect(summary).toContainText("1 hour ago");
  await expect(summary.locator("time")).toHaveAttribute("datetime",at);
  await expect(summary).toContainText("SPLIT / REDEEM");
  await expect(summary).toContainText("cached source evidence");
  await expect(summary).toContainText("Future-dated events excluded: 1");
  await expect(summary).toContainText("Records without a verified kind or time: 1");
});

test("open-position rules use the profile's exact condition and token",async({page})=>{
  await fixture(page,"dark");
  const address=rows[1].address, identity={slug:"sample-outcome",condition_id:"0x"+"7".repeat(64),asset_id:"82"};
  const row={label:"Sample market",market:"Named outcome",unit:"shares",value:"1.25",action:"OPEN",at:null,asset_id:"82",market_identity:identity};
  await page.route("**/api/explore-detail?**",route=>{
    if(new URL(route.request().url()).searchParams.get("panel")!=="positions") return route.fallback();
    expect(route.request().headers()["x-polysia-position-identity"]).toBe("1");
    return route.fulfill({json:{...stamp,address,family:"predictions",panel:"positions",coverage:"Open positions",reason:null,next_cursor:null,rows:[row]}});
  });
  await page.route("**/api/market-rules?**",route=>{
    expect(Object.fromEntries(new URL(route.request().url()).searchParams)).toEqual(identity);
    return route.fulfill({json:{...identity,outcome:row.market,question:row.label,rules:"Named source exception.",closed:false,
      scheduled_end:null,source_url:"https://gamma-api.polymarket.com/markets/slug/"+identity.slug,source:"Polymarket Gamma market",observed_at:stamp.observed_at,stale:false}});
  });
  await page.goto(base+"/trader?address="+address);
  await page.getByRole("button",{name:"Open positions",exact:true}).click();
  const opener=page.getByRole("button",{name:"Market rules for Sample market · Named outcome"});
  await opener.click();
  await expect(page.getByRole("dialog")).toContainText("Named source exception.");
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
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
    const first=page.locator(".trader-link").first();
    expect((await first.boundingBox()).y).toBeLessThan(700);
    const selected=page.getByRole("checkbox",{name:"Compare CoffeeDespiser"});
    await selected.check();
    const late=page.locator(".trader-link").last();
    await late.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading",{level:1})).toBeFocused();
    expect((await page.getByRole("heading",{level:1}).boundingBox()).y).toBeLessThan(500);
    await page.getByRole("link",{name:"Back to discovery"}).click();
    await expect(late).toBeFocused();
    await expect(selected).toBeChecked();
    await selected.uncheck();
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

test("fast filter changes, browser Back and reset retain only compatible comparison",async({page})=>{
  const state=await fixture(page,"light");
  let release;
  state.delayBoard=new Promise(resolve=>{release=resolve});
  await page.goto(base+"/");
  const selected=page.getByRole("checkbox",{name:"Compare North Quay"});
  await selected.check();
  await page.getByLabel("Topic").selectOption("sports");
  await expect.poll(()=>state.requests.some(([,op,query])=>op==="/api/explore-board" && query.includes("category=sports"))).toBe(true);
  await page.getByLabel("Topic").selectOption("esports");
  await expect(page.getByText("No traders were returned",{exact:false})).toBeVisible();
  release();
  await expect(page.getByRole("region",{name:"Ranked traders"}).getByRole("row")).toHaveCount(1);
  await page.getByLabel("Period").selectOption("month");
  await expect(page.getByText("Comparison cleared",{exact:false})).toBeVisible();
  expect(new URL(page.url()).searchParams.has("compare")).toBe(false);
  await page.goBack();
  await expect(page.getByLabel("Period")).toHaveValue("week");
  expect(new URL(page.url()).searchParams.get("compare")).toBe(rows[0].address);
  await page.getByRole("button",{name:"Reset filters"}).click();
  await expect(selected).toBeChecked();
  await expect(page.getByLabel("Topic")).toHaveValue("overall");
  expect(state.requests.filter(([,op])=>op==="/api/workspace")).toHaveLength(1);
  expect(state.writes).toEqual([]);
});

test("loaded counts deduplicate pages and retain the provider population and ceiling",async({page})=>{
  const state=await fixture(page,"light");
  await page.route("**/api/explore-board?**",route=>{
    const params=new URL(route.request().url()).searchParams;
    if(params.get("family")!=="perps") return route.fallback();
    const continued=params.get("cursor")==="second";
    return route.fulfill({json:{...general,family:"perps",category:null,total:1804,
      rows:continued ? rows.slice(1,3) : rows.slice(0,2),next_cursor:continued ? null : "second",
      coverage:"Top 1,000 accounts are browseable. Address lookup may reach beyond that ceiling."}});
  });
  await page.goto(base+"/");
  const count=page.locator(".ranking-count");
  await expect(count).toContainText("8 loaded · Total unknown");
  await page.getByLabel("Instrument").selectOption("perps");
  await expect(count).toHaveText("2 loaded of 1804");
  await page.getByRole("button",{name:"Load more"}).click();
  await expect(count).toHaveText("3 loaded of 1804");
  await expect(page.locator(".leader-table tbody tr")).toHaveCount(3);
  await expect(page.locator(".table-foot")).toContainText("Top 1,000 accounts are browseable");
  await expect(page.getByRole("button",{name:"Load more"})).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test("rediscovery reflects visible bookmarks and names collapsed filters without writing",async({page})=>{
  const state=await fixture(page,"light");
  await page.setViewportSize({width:390,height:844});
  await page.goto(base+"/trader?address="+rows[0].address);
  await page.getByRole("button",{name:"Save trader",exact:true}).click();
  await expect(page.getByRole("link",{name:"View saved trader"})).toBeVisible();
  await page.route("**/api/explore-search?*",route=>route.fulfill({json:{...stamp,
    profiles:rows.slice(0,2).map(({address,name})=>({address,name})),next_cursor:null,depth_limited:false}}));
  const destination=base+"/?q=North&category=sports&sort=volume";
  await page.goto(destination);
  const standing=page.locator("#standing-"+rows[0].address);
  const result=page.locator(".search-results a").first();
  await expect(standing).toContainText("Saved");
  await expect(result).toHaveText(/North Quay.*Saved/);
  await expect(page.locator(".search-results a").nth(1)).not.toContainText("Saved");
  await page.getByRole("button",{name:"Filters · Sports · Volume"}).click();
  await page.getByLabel("Topic").selectOption("overall");
  await page.getByRole("button",{name:"Fewer filters"}).click();
  await expect(page.getByRole("button",{name:"Filters · Volume"})).toBeVisible();
  state.workspace.selections[0].visible=false;
  await page.reload();
  await expect(standing).toBeVisible();
  await expect(standing).not.toContainText("Saved");
  await expect(result).not.toContainText("Saved");
  expect(state.writes).toEqual(["selection"]);
});

test("a conflicting bookmark edit retains both notes for deliberate reconciliation",async({page})=>{
  const state=await fixture(page,"light");
  await page.goto(base+"/trader?address="+rows[0].address);
  await page.getByRole("button",{name:"Save trader",exact:true}).click();
  await page.getByText("Saved observation and notes",{exact:true}).click();
  const notes=page.getByLabel("Research notes");
  await notes.fill("My retained draft");
  Object.assign(state.workspace.selections[0],{revision:2,note:"Saved by the other editor",label:"Verified label"});
  const save=page.getByRole("button",{name:"Save notes"});
  await save.click();
  await expect(save).toBeDisabled();
  await expect(notes).toHaveValue("My retained draft");
  await expect(page.getByRole("region",{name:"Bookmark changed"})).toContainText("Saved by the other editor");
  await page.getByRole("button",{name:"Use saved version"}).click();
  await expect(notes).toHaveValue("Saved by the other editor");
  await notes.fill("Reconciled note");
  await save.click();
  await expect(page.getByText("Bookmark saved.",{exact:true})).toBeVisible();
  expect(state.workspace.selections[0]).toMatchObject({revision:3,note:"Reconciled note",label:"Verified label"});
});

test("closing and switching protect edits; a lost save response verifies only its own revision",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const state=await fixture(page,"dark");
  await page.goto(base+"/trader?address="+rows[0].address);
  await page.getByRole("button",{name:"Save trader",exact:true}).click();
  const origin=page.getByRole("button",{name:"Open Strategy Builder"});
  await origin.click();
  const editor=page.locator("#editor");
  await expect(page.getByRole("heading",{name:"Strategy builder"})).toBeFocused();
  await page.getByRole("button",{name:"Close editor"}).click();
  await expect(origin).toBeFocused();
  await origin.click();
  await page.getByLabel("Budget (USD)",{exact:true}).fill("25.40");
  const discard=page.getByRole("dialog",{name:"Discard draft changes?"});
  const close=page.getByRole("button",{name:"Close editor"});
  await close.click();
  await expect(discard.getByRole("button",{name:"Keep editing"})).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(discard).toBeHidden();
  await expect(close).toBeFocused();
  await expect(page.getByLabel("Budget (USD)",{exact:true})).toHaveValue("25.40");
  await page.keyboard.press("Escape");
  await discard.getByRole("button",{name:"Keep editing"}).click();
  await expect(page.getByLabel("Budget (USD)",{exact:true})).toHaveValue("25.40");
  let blockedNavigation=false;
  page.once("dialog", async dialog=>{
    blockedNavigation=dialog.type()==="beforeunload";
    await dialog.dismiss();
  });
  await page.reload({timeout:2000}).catch(()=>{});
  expect(blockedNavigation).toBe(true);
  await expect(page.getByLabel("Budget (USD)",{exact:true})).toHaveValue("25.40");
  state.loseDraftReply=true;
  await editor.getByRole("button",{name:"Save draft",exact:true}).click();
  await expect(page.locator("#feedback")).toContainText("Confirmed revision 1");
  const confirmation=editor.locator(".builder-notice");
  await expect(confirmation).toBeFocused();
  await expect(confirmation).toBeInViewport({ratio:1});
  await page.keyboard.press("Tab");
  await expect(editor.getByRole("button",{name:"Start Shadow"})).not.toBeFocused();
  await expect(editor.getByRole("button",{name:"Start Shadow"})).toBeEnabled();
  expect(state.workspace.drafts[0]).toMatchObject({address:rows[0].address,revision:1,budget_usd:"25.40"});
  await page.getByLabel("Per entry (USD)").fill("4.10");
  await expect(editor.getByRole("region",{name:"Proposed revision changes"})).toContainText("3.27 → 4.10");
  state.dropDraftWrite=true;
  await editor.getByRole("button",{name:"Save draft",exact:true}).click();
  await expect(editor.getByRole("alert")).toContainText("Your inputs are still here");
  await expect(editor.getByRole("button",{name:"Save draft",exact:true})).toBeDisabled();
  await expect(page.getByLabel("Per entry (USD)")).toHaveValue("4.10");
  await editor.getByRole("button",{name:"Refresh saved workspace"}).click();
  await expect(page.locator("#feedback")).toContainText("No matching revision is confirmed");
  expect(state.workspace.drafts[0].revision).toBe(1);
  expect(state.writes).toEqual(["selection","draft","draft"]);
});

test("Forward hold heading stays legible in explicit themes against the opposite OS",async({page},info)=>{
  const {id,report}=forwardRecoveryReport();
  const state=await fixture(page,"dark");
  state.forward=report;
  const heading=page.getByRole("heading",{name:"Restored account on hold"});
  for(const [theme,opposite] of [["dark","light"],["light","dark"]]) {
    await page.emulateMedia({colorScheme:opposite});
    state.workspace.preferences.appearance=theme;
    await page.goto(base+"/joint-shadow?forward="+id);
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
    await expect(heading).toBeVisible();
    const [ink,background]=await heading.evaluate(node=>{
      for (let surface=node; surface; surface=surface.parentElement) {
        const color=getComputedStyle(surface).backgroundColor;
        if (color.startsWith("rgb(")) return [getComputedStyle(node).color,color];
        if (color!=="rgba(0, 0, 0, 0)") throw new Error("Unresolved translucent heading background "+color);
      }
      throw new Error("Heading has no painted surface");
    });
    const contrast=contrastRatio(ink,background);
    expect(contrast).toBeGreaterThanOrEqual(4.5);
    console.log("held heading",theme,ink,background,contrast.toFixed(2));
    await capture(page,info,"forward-hold-"+theme);
  }
  expect(state.writes).toEqual([]);
});

test("same-named saved drafts show exact identity and keep legible inputs",async({page},info)=>{
  const state=await fixture(page,"light");
  await page.setViewportSize({width:320,height:812});
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  state.workspace.drafts=[rows[0],rows[1],rows[1]].map((trader,index)=>({
    id:"10000000-0000-4000-8000-00000000000"+index,address:trader.address,name:"Market draft",
    revision:1,budget_usd:"17.23",entry_usd:"3.27",policy:"exit_on_later_sale",preview:"Verified rules",
  }));
  await page.goto(base+"/saved");
  const drafts=page.getByRole("article",{name:"Market draft"});
  await expect(drafts).toHaveCount(3);
  for (const [index,draft] of state.workspace.drafts.entries()) {
    await expect(drafts.nth(index)).toContainText(draft.address);
    await expect(drafts.nth(index)).toContainText(draft.id);
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  const brand=await page.getByRole("link",{name:"PolySia home"}).boundingBox();
  const appearance=await page.locator(".appearance").boundingBox();
  expect(appearance.x-(brand.x+brand.width)).toBeGreaterThanOrEqual(8);
  await capture(page,info,"saved-draft-identities");
  await drafts.filter({hasText:state.workspace.drafts[2].id}).getByRole("button",{name:"Edit"}).click();
  const editor=page.getByRole("dialog",{name:"Strategy builder"});
  await expect(editor).toContainText(state.workspace.drafts[2].address);
  await editor.getByRole("combobox",{name:"Exit rule"}).selectOption("hold_to_resolution");
  await editor.getByRole("button",{name:"Save draft",exact:true}).click();
  await expect(editor).toContainText("Revision 2");
  expect(state.workspace.drafts.find(draft=>draft.id.endsWith("2"))?.policy).toBe("hold_to_resolution");
  expect(state.workspace.drafts.find(draft=>draft.id.endsWith("1"))?.revision).toBe(1);
  const name=editor.getByRole("textbox",{name:"Draft name"});
  await name.fill("");
  await page.keyboard.press("Tab");
  await expect(name).not.toBeFocused();
  const styles=await name.evaluate(input=>{
    const {backgroundColor,borderTopColor}=getComputedStyle(input);
    return [backgroundColor,borderTopColor];
  });
  const contrast=contrastRatio(...styles);
  expect(contrast).toBeGreaterThanOrEqual(3);
  console.log("light empty unfocused Builder input border",...styles,contrast.toFixed(2));
  expect(state.writes).toEqual(["draft"]);
});

test("profile copies the exact wallet or presents a manual fallback",async({page})=>{
  const state=await fixture(page,"light");
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.copiedWallet=text}}});
  });
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.goto(base+"/trader?address="+rows[1].address);
  const copy=page.getByRole("button",{name:"Copy wallet address"});
  await copy.click();
  await expect(page.getByText("Wallet address copied.",{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.copiedWallet)).toBe(rows[1].address);
  await page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:()=>Promise.reject(new Error("Permission denied"))}}));
  await copy.click();
  await expect(page.getByText("Address selected. Use your device’s Copy command.",{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.getSelection().toString())).toBe(rows[1].address);
  await expect(page.locator(".identity-line code")).toBeFocused();
  await page.reload();
  await page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{value:undefined}));
  await copy.click();
  await expect(page.getByText("Address selected. Use your device’s Copy command.",{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.getSelection().toString())).toBe(rows[1].address);
  await expect(page.locator(".identity-line code")).toHaveText(rows[1].address);
  expect(errors).toEqual([]);
  expect(state.writes).toEqual([]);
});

test("null PnL keeps known standings and comparison remains reachable during empty and unavailable reads",async({page})=>{
  const state=await fixture(page,"dark");state.nullPnL=true;
  await page.goto(base+"/");
  const board=page.getByRole("region",{name:"Ranked traders"});
  await expect(board.getByRole("row")).toHaveCount(9);
  await expect(board).toContainText("259,193.07188199993");
  await expect(page.getByText("No PnL was reported",{exact:false})).toBeVisible();
  await expect(page.locator(".distribution-point")).toHaveCount(0);
  await page.getByLabel("Topic").selectOption("esports");
  await expect(page.getByText("No traders were returned",{exact:false})).toBeVisible();
  const jump=page.getByRole("link",{name:"Compare traders",exact:true});
  await jump.focus();await page.keyboard.press("Enter");
  await expect(page.locator("#compare-traders")).toBeFocused();
  state.fail=true;await page.getByLabel("Topic").selectOption("sports");
  await expect(page.getByRole("alert")).toContainText("temporarily unavailable");
  await jump.focus();await page.keyboard.press("Enter");
  await expect(page.locator("#compare-traders")).toBeFocused();
  state.fail=false;await page.getByRole("button",{name:"Retry",exact:true}).click();
  await expect(board.getByRole("row")).toHaveCount(9);
  expect(state.writes).toEqual([]);
});

test("narrow Builder keeps the full trading wallet, last preview and entered limits during recovery",async({page})=>{
  const state=await fixture(page,"dark");const trader=rows[2];
  await page.goto(base+"/trader?address="+trader.address);
  await page.getByRole("button",{name:"Save trader",exact:true}).click();
  await page.getByRole("button",{name:"Open Strategy Builder"}).click();
  const dlg=page.getByRole("dialog",{name:"Strategy builder"});
  for(const width of [320,390]) {
    await page.setViewportSize({width,height:844});
    const budget=dlg.getByLabel("Budget (USD)",{exact:true});
    await expect(dlg.locator("#preview")).toContainText(trader.address);
    const fits=()=>dlg.evaluate(dialog=>{
      const edge=dialog.getBoundingClientRect();
      return document.documentElement.scrollWidth===innerWidth && dialog.scrollWidth<=dialog.clientWidth &&
        [...dialog.querySelectorAll("form,input,select,.builder-review,.builder-trader,.wallet,#preview")].every(el=>{
          const rect=el.getBoundingClientRect();
          return el.scrollWidth<=el.clientWidth+1 && rect.left>=edge.left && rect.right<=edge.right;
        });
    });
    expect(await fits()).toBe(true);
    state.failPreview=true;await budget.fill(width===320?"101.23":"201.34");
    await expect(dlg.getByText("Preview unavailable.",{exact:true})).toBeVisible();
    await expect(dlg.getByText("Previous preview",{exact:false})).toBeVisible();
    await expect(dlg.locator(".builder-trader .wallet")).toHaveText(trader.address);
    await expect(dlg.getByRole("button",{name:"Save draft",exact:true})).toBeDisabled();
    expect(await fits()).toBe(true);
    state.failPreview=false;await dlg.getByRole("button",{name:"Retry preview"}).click();
    await expect(dlg.getByRole("button",{name:"Save draft",exact:true})).toBeEnabled();
  }
  expect(state.writes).toEqual(["selection"]);
});

test("Discovery to Builder controls provide a 44px ordinary target at each reference width",async({page},info)=>{
  const state=await fixture(page,"dark");
  const sizes=[];
  async function measure(scope,surface,width) {
    const data=await scope.locator('a[href],button:not(.distribution-point),select,textarea,input:not([type=checkbox]),label.check-target,summary').evaluateAll(elements=>elements
      .filter(el=>el.getClientRects().length && !el.classList.contains("skip"))
      .map(el=>{const box=el.getBoundingClientRect();return {name:el.getAttribute("aria-label")||el.labels?.[0]?.textContent.trim()||el.innerText?.trim()||el.name||el.tagName,width:box.width,height:box.height}}));
    expect(data.length).toBeGreaterThan(0);
    sizes.push({width,surface,targets:data});
    expect(data.filter(d=>d.width<44 || d.height<44)).toEqual([]);
  }
  for(const width of [1440,390,320]) {
    await page.setViewportSize({width,height:900});
    await page.goto(base+"/");
    await page.getByRole("checkbox").first().check();
    await expect(page.locator(".comparison-row header a")).toBeVisible();
    if(width<581) await page.getByRole("button",{name:"Filters",exact:true}).click();
    await measure(page.locator("#research"),"Discovery",width);
    await page.getByRole("link",{name:/^North Quay 0x/}).click();
    const publicLink=page.getByRole("link",{name:"Public profile"});
    await expect(publicLink).toHaveAttribute("href","https://polymarket.com/profile/"+rows[0].address);
    const save=page.getByRole("button",{name:"Save trader",exact:true});
    if(width===1440)await save.click();
    await expect(page.getByRole("link",{name:"View saved trader"})).toBeVisible();
    await measure(page.locator("#research"),"Profile",width);
    await page.getByRole("button",{name:width===1440?"Open Strategy Builder":"Edit draft",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"Strategy builder"});
    await expect(dialog.getByRole("button",{name:"Save draft"})).toBeEnabled();
    await measure(dialog,"Builder",width);
    await dialog.getByRole("button",{name:"Save draft",exact:true}).click();
    await expect(dialog.getByRole("button",{name:"Start Shadow"})).toBeEnabled();
    await dialog.getByRole("button",{name:"Close editor"}).click();
    await page.goto(base+"/saved");
    const edit=page.getByRole("button",{name:"Edit",exact:true});
    await expect(edit).toBeVisible();
    await measure(page.locator("#research"),"Saved",width);
    await edit.click();await expect(dialog.getByRole("button",{name:"Save draft",exact:true})).toBeEnabled();
    await measure(dialog,"Saved Builder",width);
    await dialog.getByRole("button",{name:"Close editor"}).click();
  }
  expect(state.writes.filter(path=>path==="draft")).toHaveLength(3);
  await writeFile(info.outputPath("ordinary-targets.json"),JSON.stringify(sizes,null,2));
});

test("external profile follows exact current Predictions evidence",async({page})=>{
  const state=await fixture(page,"light"), wallet=rows[1].address;
  const profile=page.getByRole("link",{name:"Public profile"});
  await page.goto(base+"/trader?address="+wallet);
  await expect(profile).toHaveAttribute("href","https://polymarket.com/profile/"+wallet);
  await expect(profile).toHaveAttribute("target","_blank");
  state.partial=true;
  await page.reload();await expect(page.getByText("Cached evidence ·",{exact:true})).toBeVisible();
  await expect(profile).toHaveCount(0);state.partial=false;
  await page.goto(base+"/trader?address=0x"+"f".repeat(40));
  await expect(page.getByText("Official PnL rank",{exact:true})).toBeVisible();
  await expect(profile).toHaveCount(0);
  await page.goto(base+"/trader?family=perps&address="+wallet);
  await expect(page.getByText("Official PnL rank",{exact:true})).toBeVisible();
  await expect(profile).toHaveCount(0);
  await page.goto(base+"/trader?address="+wallet);
  await expect(profile).toBeVisible();
  await page.route("**/api/explore-wallet?**",r=>r.fulfill({status:503,json:{error:"Standing unavailable."}}));
  await page.getByRole("button",{name:"Refresh standing"}).click();
  await expect(page.getByText("Standing unavailable.",{exact:false})).toBeVisible();
  await expect(profile).toHaveCount(0);
});

for(const theme of ["light","dark"]) test("profile keeps comparison scope, metric basis and distinct evidence targets in "+theme,async({browser})=>{
  const context=await browser.newContext({hasTouch:true,viewport:{width:390,height:844},colorScheme:theme});
  try {
    const page=await context.newPage();
    await fixture(page,theme);
    const chosen=[rows[1],rows[0]].map(row=>row.address);
    await page.goto(base+"/trader?address="+rows[2].address+"&compare="+chosen.join(","));
    const assessment=page.locator(".budget-check").first();
    await assessment.locator("summary").click();
    const assess=async(button,addresses)=>{
      expect(await assessment.locator(".assessment-identities code").allTextContents()).toEqual(addresses);
      const submitted=page.waitForRequest(r=>r.url().endsWith("/api/research-shortlist"));
      await assessment.getByRole("button",{name:button,exact:true}).click();
      expect((await submitted).postDataJSON().addresses).toEqual(addresses);
      await expect(assessment.locator(".decision-row code")).toHaveText(addresses);
    };
    await assess("Check selected traders",chosen);
    await expect(page.locator(".metric-strip")).toContainText(definitions.pnl.meaning);
    await expect(page.locator(".history-figure figcaption")).toContainText("Public PnL");
    await expect(page.locator(".detail-content")).toContainText("Daily observations");
    const tabs=page.locator(".detail-tabs button");
    await expect(tabs).toHaveCount(5);
    for(const width of [320,390]){
      await page.setViewportSize({width,height:844});
      await tabs.first().scrollIntoViewIfNeeded();
      for(const tab of await tabs.all()){
        const hit=await tab.evaluate(button=>{
          const rect=button.getBoundingClientRect(),range=document.createRange();
          range.selectNodeContents(button);
          const label=range.getBoundingClientRect();
          return {exclusive:[label.left+1,(rect.left+rect.right)/2,label.right-1].every(x=>document.elementFromPoint(x,(rect.top+rect.bottom)/2)===button),
            contained:label.left>=rect.left && label.right<=rect.right,visible:rect.left>=0 && rect.right<=innerWidth};
        });
        expect(hit).toEqual({exclusive:true,contained:true,visible:true});
        await tab.tap();await expect(tab).toHaveAttribute("aria-pressed","true");
      }
      await tabs.first().focus();
      for(let i=0;i<5;i++){
        if(i)await page.keyboard.press("Tab");
        await expect(tabs.nth(i)).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(tabs.nth(i)).toHaveAttribute("aria-pressed","true");
      }
    }
    await page.goto(base+"/trader?address="+rows[2].address);
    await assessment.getByText("Check this wallet’s simulation budget",{exact:true}).click();
    await assess("Check this wallet",[rows[2].address]);
  } finally {await context.close()}
});

test("profile presents each provider metric, reported units, and unavailable history",async({page})=>{
  await fixture(page,"light");
  const wallet=rows[0].address;
  for(const [family,period,basis,pnlUnit,volumeUnit] of [
    ["combos","all","Lifetime realized PnL. Combos category only.","USDC","unavailable"],
    ["perps","week","Realized PnL after trading fees and including funding. Excludes unrealized gains.","USD","USD notional"],
  ]){
    const provider=family+" provider fixture";
    await page.route("**/api/explore-wallet?**",route=>route.fulfill({json:{...general,family,category:null,period,address:wallet,source:provider,
      definitions:{pnl:{id:family+".pnl",unit:pnlUnit,meaning:basis},volume:{id:family+".volume",unit:volumeUnit,meaning:"Volume coverage for "+family}},
      rows:[{...rows[0],pnl:null,volume:null}],observation_id:null}}));
    const coverage=family==="perps"?"Unavailable in the public account contract.":"One-month view, source fidelity 1d. Wallet cumulative realized Combos only.";
    await page.route("**/api/explore-detail?**",route=>route.fulfill({json:{...stamp,family,address:wallet,panel:"history",coverage,source:provider,
      reason:family==="perps"?"Authenticated account access required.":null,next_cursor:null,rows:family==="perps"?[]:
        ["1.00","-0.18"].map((value,i)=>({label:"Cumulative realized PnL",at:"2026-12-0"+(i+1)+"T00:00:00Z",value,unit:pnlUnit,market:null,action:null}))}}));
    await page.goto(base+"/trader?family="+family+"&period="+period+"&address="+wallet+"&compare="+wallet);
    const standing=page.locator(".metric-strip"),compare=page.locator("#compare-traders"),history=page.locator(".detail-content");
    await expect(standing).toContainText(basis);await expect(standing).toContainText("PnL · "+pnlUnit);
    await expect(standing).toContainText("Volume · "+volumeUnit);await expect(standing).toContainText("Unavailable");
    await expect(compare).toContainText(basis);await expect(compare).toContainText(provider);
    await expect(history).toContainText(coverage);await expect(history).toContainText(provider);
    await expect(page.locator(".budget-check")).toHaveCount(0);
    if(family==="perps"){
      await expect(history).toContainText("Authenticated account access required.");await expect(history.locator("figure")).toHaveCount(0);
    }else{
      await expect(history.locator("figcaption")).toContainText("Cumulative realized PnL · USDC");
    }
    await page.unroute("**/api/explore-wallet?**");await page.unroute("**/api/explore-detail?**");
  }
});

for(const policy of ["hold_to_resolution","exit_on_later_sale"]) test("server entry illustrations stay attached to their wallet for "+policy,async({page},info)=>{
  await fixture(page,"light");
  const [fit,miss]=rows;
  const book={at:stamp.observed_at,ask:"0.3146",depth:"14.11",minimum:"13.42",minimum_cost:"4.264152"};
  const sample={...stamp,book,sample_size:2,more:false,market:"Held-out binary",outcome:"No",price:"0.3182",trade_at:stamp.observed_at};
  const quote={source_at:book.at,ask_usd_per_share:book.ask,requested_shares:"16.58",gross_usd:"5.216068",assumed_fee_usd:"0.052161",
    reserve_usd:"5.268229",minimum_shares:book.minimum,ask_depth_shares:book.depth};
  const cap={basis:"initial_budget",spendable_usd:"28.09",entry_usd:"5.27",cash_allowances:5,remaining_approvals:4,hold:null,full_allowance_entries:4};
  let legacy=false;
  await page.route("**/api/research-shortlist",async route=>{
    expect(route.request().headers()["x-polysia-entry-illustrations"]).toBe("1");
    const body=route.request().postDataJSON();expect(body).toEqual({addresses:[fit.address,miss.address],budget_usd:"28.09",entry_usd:"5.27",policy});
    await route.fulfill({json:{budget_usd:body.budget_usd,entry_usd:body.entry_usd,policy,considered:2,eligible:1,excluded:1,unknown:0,
      universe:"Only these two wallets.",...(!legacy && {entry_capacity:cap}),results:[
        {address:fit.address,status:"observed_fit",observation_id:"a".repeat(64),reason:"Captured fit.",sample,...(!legacy && {entry_quote:quote})},
        {address:miss.address,status:"no_match",observation_id:"b".repeat(64),reason:"Requested order below the market minimum.",sample:null,...(!legacy && {entry_quote:null})}
      ]}});
  });
  await page.goto(base+"/?compare="+[fit.address,miss.address].join(","));
  await page.getByText("Check a simulation budget",{exact:true}).click();
  await page.getByLabel("Total simulation budget (USD)").fill("28.09");
  await page.getByLabel("Per-entry allowance (USD)").fill("5.27");
  await page.getByLabel("Simulation exit rule").selectOption(policy);
  const check=page.getByRole("button",{name:"Check selected traders"});await check.click();
  const assessment=page.getByRole("region",{name:"Budget assessment"});
  await expect(assessment).toContainText("4 full-allowance entries");
  const captured=assessment.locator("article").nth(0),rejected=assessment.locator("article").nth(1);
  for(const field of ["16.58 shares requested","0.3146 USD/share","0.3182 USD/share","5.216068 USD","0.052161 USD","5.268229 USD",
    "13.42 shares","14.11 shares",stamp.observed_at,fit.address]) await expect(captured).toContainText(field);
  await expect(rejected).toContainText("Requested order below the market minimum.");
  await expect(rejected).toContainText("Share conversion unavailable");
  await capture(page,info,"entry-illustration");
  legacy=true;await check.click();
  await expect(assessment).toContainText("Initial entry capacity unavailable");
  await expect(captured).toContainText("Share conversion unavailable");
  await expect(captured).not.toContainText("5.268229");
});

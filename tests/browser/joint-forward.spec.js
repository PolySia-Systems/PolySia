import {test,expect} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("create, reconcile and explicitly control two revisioned strategies on one forward account",async ({page,request},info)=>{
  const choices=(await (await request.get("/api/workspace")).json()).drafts.filter(d=>d.policy==="exit_on_later_sale");
  expect(choices.length,"Seed two saved later-sale drafts in the disposable browser project").toBeGreaterThanOrEqual(2);
  const [a,b]=choices;
  await page.goto("/runs");
  await page.getByRole("link",{name:"Shared Shadow accounts",exact:true}).click();
  await page.getByLabel("First strategy").selectOption(a.id);
  await page.getByLabel("Second strategy").selectOption(b.id);
  await page.getByLabel("Shared starting cash (USD)").fill("25.00");
  await page.getByLabel("Per-outcome limit (USD)").fill("0.01");
  const create=page.getByRole("button",{name:"Create Shadow account"});
  await create.click();
  await expect(page.getByRole("alert")).toContainText("fixed entries");
  await expect(page.getByLabel("Shared starting cash (USD)")).toHaveValue("25.00");
  await page.getByLabel("Per-outcome limit (USD)").fill("10.00");
  let sent;
  await page.route("**/api/joint-forward-start",async r=>{
    sent=r.request().postDataJSON();expect((await r.fetch()).ok()).toBe(true);await r.abort();
  },{times:1});
  await create.click();
  await expect(page.getByRole("alert")).toContainText("same settings");
  await create.click();
  await expect(page).toHaveURL(new RegExp("forward="+sent.shared_account_id));
  await expect(page.getByRole("heading",{name:"Public monitoring off"})).toBeVisible();
  expect((await (await request.get("/api/joint-list")).json()).accounts.filter(r=>r.id===sent.shared_account_id)).toHaveLength(1);
  const resume=page.getByRole("button",{name:"Resume entries for "+a.name});
  const stop=page.getByRole("button",{name:"Stop monitoring and pause entries"});
  await expect(resume).toBeDisabled();
  await page.getByRole("button",{name:"Enable public monitoring"}).click();
  await expect(resume).toBeEnabled();
  await resume.click();
  await expect(page.getByRole("button",{name:"Pause entries for "+a.name})).toBeEnabled();
  const url=await page.getByRole("link",{name:"Download account evidence"}).getAttribute("href");
  const report=async ()=>(await request.get(url)).json();
  const active=await report();
  expect(active.config.members[a.id].revision).toBe(a.revision);
  expect(active.config.members[b.id].revision).toBe(b.revision);
  expect(active.state.members[a.id].paused).toBe(false);expect(active.state.members[b.id].paused).toBe(true);
  await page.route("**/api/joint-report?*",r=>r.fulfill({status:503,json:{error:"Test report outage."}}),{times:1});
  await page.getByRole("button",{name:"Refresh account"}).click();
  await expect(page.getByRole("alert")).toContainText("last verified");
  await expect(stop).toBeDisabled();
  await page.getByRole("button",{name:"Refresh account"}).click();
  await expect(stop).toBeEnabled();
  await expect(page.getByText("Stopping monitoring pauses both strategies",{exact:false})).toBeVisible();
  await stop.click();
  await expect(page.getByRole("heading",{name:"Public monitoring off"})).toBeVisible();
  const stopped=await report();
  expect(stopped.state.supervised).toBe(false);
  expect(Object.values(stopped.state.members).every(m=>m.paused)).toBe(true);
  await page.reload();
  await expect(page.getByRole("heading",{name:"Public monitoring off"})).toBeVisible();
  for (const width of [1366,390]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect((await new AxeBuilder({page}).analyze()).violations).toEqual([]);
    await page.screenshot({path:info.outputPath("shared-account-"+width+".png"),fullPage:true});
  }
  await page.getByRole("link",{name:"View UTC period report"}).click();
  const response=page.waitForResponse(r=>r.url().includes("/api/joint-period?"));
  await page.getByRole("button",{name:"Show period report"}).press("Enter");
  const period=await (await response).json();
  expect(period.shared_account_id).toBe(sent.shared_account_id);
  expect(period.mode).toBe("joint_shadow_forward");
  expect(Number(period.period.closing.cash_usd)).toBe(25);
  await expect(page.getByRole("heading",{name:"Account balances"})).toBeVisible();
  await page.getByRole("link",{name:"Back to shared account"}).click();
  await page.getByRole("link",{name:"All shared accounts"}).click();
  await expect(page.getByRole("link",{name:a.name+" + "+b.name}).or(page.getByRole("link",{name:b.name+" + "+a.name})).first()).toBeVisible();
  await info.attach("shared-account",{body:JSON.stringify({id:sent.shared_account_id,revisions:sent.drafts,starting:stopped.request.starting_cash_usd,
    limit:stopped.request.asset_cap_usd,cash:stopped.state.cash_usd,supervised:stopped.state.supervised,polls:stopped.state.poll_count}),
    contentType:"application/json"});
});

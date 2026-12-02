import {test, expect} from "@playwright/test";

const anchor = 1800000000000;
const leader = "0x" + "1".repeat(40);
const buy = {id:"buy", leader, asset:"YES01", side:"BUY", source_ms:anchor + 500, received_ms:anchor + 1000,
  shares:"10", price:"0.50", book:{source_ms:anchor + 700, received_ms:anchor + 900, bid:"0.49", ask:"0.50",
    bid_size:"10", ask_size:"5", minimum:"1", tick:"0.01"}};
const file = content => ({name:"recorded.json", mimeType:"application/json", buffer:Buffer.from(content)});

test("launch, retry, reopen and control two saved revisions on one Shadow account", async ({page,request},testInfo) => {
  await page.goto("/#runs");
  await page.getByRole("link",{name:"Shared-account replays"}).click();
  await expect(page.getByRole("link",{name:"PolySia home"})).toHaveAttribute("href","/");
  await expect(page.getByRole("link",{name:"Explore"})).toHaveAttribute("href","/explore");
  await expect(page.getByRole("link",{name:"Shadow runs"})).toHaveAttribute("aria-current","location");
  const first = page.getByLabel("First strategy");
  const second = page.getByLabel("Second strategy");
  const amber = first.locator("option").filter({hasText:"Amber test strategy"});
  const violet = first.locator("option").filter({hasText:"Violet test strategy"});
  const a = await amber.getAttribute("value"), b = await violet.getAttribute("value");
  const earliest = a < b ? "Amber" : "Violet";
  await first.selectOption(a);
  await second.selectOption(a);
  await page.getByLabel("Shared starting cash").fill("4.04");
  await page.getByLabel("Start time").fill("2027-01-15T08:00:00");
  await page.getByLabel("Observation file").setInputFiles(file("bad"));
  const launch = page.getByRole("button",{name:"Create simulated replay"});
  await launch.click();
  await expect(page.getByRole("status")).toContainText("distinct");
  await second.selectOption(b);
  await launch.click();
  await expect(page.getByRole("status")).toContainText("could not proceed");
  await page.getByLabel("Observation file").setInputFiles(file(JSON.stringify([buy])));
  let startPayload;
  await page.route("**/api/joint-start",async route => {
    startPayload = route.request().postDataJSON();
    const committed = await route.fetch();
    expect(committed.ok()).toBeTruthy();
    await route.abort();
  },{times:1});
  await launch.click();
  await expect(page.getByRole("status")).toContainText("retrying");
  await launch.click();
  const replay = startPayload.replay;
  await expect(page).toHaveURL(new RegExp(replay));
  const matches = (await (await request.get("/api/joint-list")).json()).replays.filter(r => r.id === replay);
  expect(matches).toHaveLength(1);
  const before = await (await request.get("/api/joint-report?replay=" + replay)).json();
  await page.getByRole("button",{name:"Step once"}).click();
  await expect(page.locator("#phase")).toContainText("Pending BUY");
  const stale = await request.post("/api/joint-step",{headers:{Origin:new URL(page.url()).origin},
    data:{replay,version:before.version}});
  expect(stale.status()).toBe(409);
  await page.getByRole("button",{name:"Pause entries for " + earliest + " test strategy"}).click();
  await expect(page.locator("#history")).toContainText("Unsubmitted entry suppressed");
  await page.reload();
  await expect(page.locator("#identity")).toHaveText(replay);
  await expect(page.locator("#members")).toContainText("Entries paused");
  await page.getByRole("button",{name:"Run remaining tape"}).click();
  await expect(page.locator("#phase")).toContainText("Replay finished", {timeout:45000});
  await expect(page.locator("#history")).toContainText("4.00 shares at $0.5");
  const evidence = await (await request.get("/api/joint-report?replay=" + replay)).json();
  expect(Number(evidence.shared_spendable_usd)).toBe(2.02);
  expect(Number(evidence.reserved_usd)).toBe(0);
  expect(Number(evidence.state.fees_usd)).toBe(.02);
  for (const width of [320,390]) {
    await page.setViewportSize({width,height:844});
    const layout = await page.locator(".mast").evaluate(mast => {
      const header = mast.getBoundingClientRect();
      return {
        fitsPage:document.documentElement.scrollWidth <= innerWidth,
        clipped:[...mast.querySelectorAll("a")].filter(link=>{
          const rect = link.getBoundingClientRect();
          return rect.top < header.top || rect.bottom > header.bottom + 1 ||
            rect.left < header.left || rect.right > header.right + 1;
        }).map(link=>link.textContent),
        headingBelow:document.querySelector("h1").getBoundingClientRect().top >= header.bottom
      };
    });
    expect(layout).toEqual({fitsPage:true, clipped:[], headingBelow:true});
  }
  await page.screenshot({path:testInfo.outputPath("joint-finished-mobile.png"),fullPage:true});
  await page.setViewportSize({width:1366,height:880});
  await page.screenshot({path:testInfo.outputPath("joint-finished-desktop.png"),fullPage:true});

  await page.locator("#setup summary").click();
  await first.selectOption(a);
  await second.selectOption(b);
  await page.getByLabel("Shared starting cash").fill("4.04");
  await page.getByLabel("Start time").fill("2027-01-15T08:00:00");
  await page.getByLabel("Observation file").setInputFiles(file(JSON.stringify([buy])));
  await launch.click();
  await expect(page.locator("#identity")).not.toHaveText(replay);
  await page.getByRole("button",{name:"Run remaining tape"}).click();
  await expect(page.locator("#phase")).toContainText("Replay finished", {timeout:45000});
  await expect(page.locator("#history")).toContainText("1.00 shares at $0.5");
  await expect(page.locator("#history")).toContainText("4.00 shares at $0.5");
  const shared = await (await request.get("/api/joint-report?replay=" + await page.locator("#identity").textContent())).json();
  expect(Number(shared.shared_spendable_usd)).toBe(1.515);
  expect(Number(shared.state.fees_usd)).toBe(.025);
  await page.screenshot({path:testInfo.outputPath("joint-shared-depth.png"),fullPage:true});
});


test("present returned positive and zero payouts as settled historical positions", async ({page,request}) => {
  await page.goto("/joint-shadow");
  const drafts = (await (await request.get("/api/workspace")).json()).drafts.filter(d =>
    ["Amber test strategy","Violet test strategy"].includes(d.name));
  expect(drafts).toHaveLength(2);
  const headers = {Origin:new URL(page.url()).origin};
  for (const payout of ["1","0"]) {
    const replay = crypto.randomUUID();
    const resolution = {id:"resolved", leader, asset:"YES01", side:"RESOLVE",
      source_ms:anchor + 1500, received_ms:anchor + 2000, payout};
    const clock = {...resolution, id:"returned", side:"TICK", received_ms:anchor + 63000};
    const response = await request.post("/api/joint-start", {headers, data:{replay, cash:"4.04", start_ms:anchor,
      drafts:drafts.map(d=>[d.id,d.revision]), tape:JSON.stringify([buy,resolution,clock])}});
    expect(response.ok()).toBeTruthy();
    await page.goto("/joint-shadow?replay=" + replay);
    await page.getByRole("button",{name:"Run remaining tape"}).click();
    await expect(page.locator("#phase")).toContainText("Replay finished",{timeout:45000});
    const members = page.locator("#members");
    await expect(members).toContainText("Settled YES01: $" + (payout === "1" ? "4" : "0") + " returned to shared cash");
    await expect(members).toContainText("Historical purchase cost $2.02");
    await expect(members).not.toContainText("awaiting settlement");
    await expect(page.locator("#history")).toContainText("YES01 | $" + (payout === "1" ? "4" : "0") + " returned to shared cash");
  }
});

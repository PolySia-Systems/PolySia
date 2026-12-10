import {test,expect} from "@playwright/test";

const recent="54c5c6e7-d8d1-4389-b73c-d309919ac319";
const older="52dc218f-ffc3-42eb-9b2b-6e7572ebbb31";
const cursor="1800000000000:"+recent;

for (const forward of [true,false]) {
  const mode=forward ? "joint_shadow_forward" : "joint_shadow_replay";
  test(mode+" retains saved choices while an older page fails and recovers",async ({page})=>{
    const row=(id,name)=>({id,mode,members:{a:{name},b:{name:"Second strategy"}}});
    let attempts=0,workspaceReads=0;
    page.on("request",request=>{
      if (new URL(request.url()).pathname==="/api/workspace") workspaceReads++;
    });
    await page.route("**/api/joint-list?*",async route=>{
      const params=new URL(route.request().url()).searchParams;
      expect(params.get("mode")).toBe(mode);
      if (!params.has("cursor")) return route.fulfill({json:{accounts:[row(recent,"Recent")],next_cursor:cursor}});
      expect(params.get("cursor")).toBe(cursor);
      if (++attempts===1) return route.fulfill({status:503,json:{error:"Directory is temporarily unavailable."}});
      return route.fulfill({json:{accounts:[row(older,"Earlier")],next_cursor:null}});
    });
    await page.goto(forward ? "/joint-shadow?forward" : "/joint-shadow");
    const control=page.getByRole("button",{name:forward ? "Load older accounts" : "Load older replays"});
    const retained=forward ? page.getByRole("link",{name:"Recent + Second strategy"}) : page.getByLabel("Saved replays");
    await expect(retained).toBeVisible();
    if (!forward) await retained.selectOption(recent);
    await control.focus();
    await control.press("Enter");
    await expect(page.getByText(/Previously loaded/)).toBeVisible();
    await expect(retained).toBeVisible();
    const retry=page.getByRole("button",{name:forward ? "Retry older accounts" : "Retry older replays"});
    await expect(retry).toBeFocused();
    await retry.press("Enter");
    if (forward) {
      const account=page.getByRole("link",{name:"Earlier + Second strategy"});
      await expect(account).toBeFocused();
      await expect(account).toHaveAttribute("href","/joint-shadow?forward="+older);
    } else {
      await expect(retained).toBeFocused();
      await expect(retained).toHaveValue(recent);
      await retained.selectOption(older);
      await expect(retained).toHaveValue(older);
    }
    await expect(retry).toHaveCount(0);
    expect(attempts).toBe(2);
    expect(workspaceReads).toBe(1);
  });
}

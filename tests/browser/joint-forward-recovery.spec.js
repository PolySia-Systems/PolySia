import {test,expect} from "@playwright/test";

test("restored and partial evidence explains required recovery without enabling entries",async ({page})=>{
  const id="00000000-0000-4000-8000-000000000022";
  const a="00000000-0000-4000-8000-000000000023",b="00000000-0000-4000-8000-000000000024";
  const leader="0x"+"7".repeat(40);
  const member={revision:2,leader,budget_usd:"12.00",entry_usd:"1.50",policy:"exit_on_later_sale"};
  const allocation={paused:true,gap:true,available_usd:"10.50",fees_usd:"0.02",lots:{YES:{shares:"2.00",cost_basis_usd:"1.50"}}};
  const state={cash_usd:"19.50",fees_usd:"0.02",supervised:false,restore_hold:true,capacity_reached:false,
    omitted:0,last_poll_ms:1800000005050,poll_count:1,members:{[a]:allocation,[b]:{...allocation,lots:{}}},
    pending:null,receipts:[{received_ms:1800000005050,new:0,issues:{[leader]:"Activity continuation remains"},
      readers:{[leader]:{rows:64,clipped:true,received_ms:1800000005050,error:null}}}],
    journal:[{kind:"expired public evidence",member:a,received_ms:1800000005050}]};
  const report={shared_account_id:id,version:"a".repeat(64),request:{start_ms:1800000000000,starting_cash_usd:"21.00",asset_cap_usd:"10.00"},
    config:{mode:"joint_shadow_forward",source:"public",reader_slots:1,valuation:"Open shares are unmarked.",fee_model:"Modeled costs",settlement_model:"Modeled settlement.",
      members:{[a]:{...member,name:"Strategy A"},[b]:{...member,name:"Strategy B"}}},state,
    observation_coverage:{recent_receipts:1,partial_receipts:0,earlier_unknown:0,wallets:{[leader]:{
      affected_receipts:1,first_ms:1800000005050,last_ms:1800000005050,last_reason:"Activity continuation remains"}}},
    shared_spendable_usd:"19.50",reserved_usd:"0.00"};
  const mutations=[];
  let wrong=false;
  await page.route("**/api/joint-*",r=>{
    if(r.request().method()==="POST"){mutations.push(r.request().postDataJSON());return r.fulfill({status:409,json:{error:"It changed. Refresh account."}})}
    return r.fulfill({json:wrong ? {...report,shared_account_id:b} : report});
  });
  await page.goto("/joint-shadow?forward="+id);
  await expect(page.getByRole("heading",{name:"Restored account on hold"})).toBeVisible();
  await expect(page.getByText("2.00 shares",{exact:false}).first()).toBeVisible();
  await expect(page.getByText("Activity continuation remains",{exact:true})).toBeVisible();
  await expect(page.getByText(/1 receipt with an observation gap/)).toBeVisible();
  await expect(page.getByRole("button",{name:"Resume entries for Strategy A"})).toBeDisabled();
  await page.getByRole("button",{name:"Release restore hold"}).click();
  await expect(page.getByRole("alert")).toContainText("It changed.");
  await expect(page.getByRole("button",{name:"Release restore hold"})).toBeDisabled();
  wrong=true;await page.getByRole("button",{name:"Refresh account"}).click();
  await expect(page.getByRole("alert")).toContainText("another account");
  expect(mutations).toEqual([{shared_account_id:id,version:report.version}]);
  wrong=false;await page.getByRole("button",{name:"Refresh account"}).click();
  await expect(page.getByRole("button",{name:"Release restore hold"})).toBeEnabled();
  await expect(page.getByRole("button",{name:"Resume entries for Strategy B"})).toBeDisabled();
});

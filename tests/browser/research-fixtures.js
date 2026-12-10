export const preferences={appearance:"system",time_zone:"UTC",budget_usd:"100.00",entry_usd:"5.00",policy:"hold_to_resolution"};
export function bookmark(address,name){
  const observed_at="2026-01-02T10:00:00Z";
  return {address,name,family:"predictions",revision:1,label:"",note:"",visible:true,saved_at:observed_at,
    evidence:{address,name,period:"week",rank:8,pnl:"2.00",volume:"4.00",source:"Fixture",observed_at,stale:false}};
}
export function boardPage(period,rows,next_cursor=null) {
  return {source:"Fixture",observed_at:"2026-01-02T10:00:00Z",stale:false,family:"predictions",category:"overall",period,sort:"pnl",
    definitions:{pnl:{id:"window",unit:"USDC",meaning:"Marked equity change."},volume:{id:"volume",unit:"shares",meaning:"Total share volume."}},rows,provider_at:null,total:null,next_cursor,coverage:"Explicit fixture rows."};
}
export async function beginDraft(page) {
  // A repeated QA run may already have saved the same public wallet.
  const save=page.getByRole("button",{name:"Save trader",exact:true});
  await Promise.race([save.waitFor(),page.locator(".saved-link").waitFor()]);
  if(await save.isVisible())await save.click();
  const address=await page.locator(".identity-line code").innerText();
  const build=page.getByRole("button",{name:"Open Strategy Builder",exact:true});
  const edit=page.getByRole("button",{name:"Edit draft",exact:true});
  const drafts=page.getByRole("link",{name:/^View .* drafts$/});
  await Promise.race([build.waitFor(),edit.waitFor(),drafts.waitFor()]);
  if(await build.isVisible())return build.click();
  const workspace=await (await page.request.get("/api/workspace")).json();
  const existing=workspace.drafts.find(d=>d.address===address);
  if(!existing)throw new Error("Missing draft for the selected public identity.");
  await page.goto("/saved");
  const row=page.getByRole("article").filter({has:page.getByText(existing.name,{exact:true})});
  await row.getByRole("button",{name:"Duplicate",exact:true}).first().click();
}

export function forwardRecoveryReport() {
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
  return {id,b,report};
}

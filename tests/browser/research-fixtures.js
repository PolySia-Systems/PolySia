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

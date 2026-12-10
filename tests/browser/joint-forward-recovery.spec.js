import {test,expect} from "@playwright/test";
import {forwardRecoveryReport} from "./research-fixtures.js";

test("restored and partial evidence explains required recovery without enabling entries",async ({page})=>{
  const {id,b,report}=forwardRecoveryReport();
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

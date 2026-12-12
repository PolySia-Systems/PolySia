import {copyFile, stat, writeFile} from "node:fs/promises";
import {basename} from "node:path";

// Limit reports to fixed selectors and numbers. Never serialize page text, URLs, errors or traces.
export function geometry(page, family) {
  const selectors = family === "builder"
    ? ["html", "#editor", ".builder-body", "#draft-form", ".builder-review", ".builder-footer"]
    : ["html", ".leader-table", ".ranking-panel [role=alert]"];
  return page.evaluate(selectors => {
    const boxes = {};
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      if (!element) continue;
      const {x,y,width,height} = element.getBoundingClientRect();
      const {scrollWidth,clientWidth} = element;
      boxes[selector] = {x,y,width,height,scrollWidth,clientWidth,overflow:scrollWidth-clientWidth};
    }
    return {width:innerWidth,height:innerHeight,scale:devicePixelRatio,boxes};
  }, selectors);
}

export async function retainFailure(page, info, family) {
  if (!["failed","timedOut"].includes(info.status)) return;
  const report = await geometry(page,family).catch(() => ({viewport:page.viewportSize()}));
  await writeFile(info.outputPath(family+"-geometry.json"), JSON.stringify(report,null,2));
  if (family === "research") {
    const diff = info.attachments.find(item => item.path &&
      /^(standing-(dark|light)-(wide|narrow)|ranking-unavailable-dark)-diff\.png$/.test(basename(item.path)));
    if (diff && (await stat(diff.path)).size <= 2*1024*1024)
      await copyFile(diff.path,info.outputPath("research-diff.png"));
  }
}

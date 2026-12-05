import {build,createServer} from "vite";
import {writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {resolve} from "node:path";
import react from "@vitejs/plugin-react";

const target=new URL(process.env.POLYSIA_TEST_URL || "http://127.0.0.1:18767");
if(target.protocol!=="http:" || target.hostname!=="127.0.0.1" || target.username || target.password || target.pathname!=="/" || target.search || target.hash)
  throw new Error("Use the loopback URL of the isolated QA service.");
const health=await (await fetch(new URL("/health",target),{signal:AbortSignal.timeout(6000),redirect:"error"})).json();
if(health.application!=="polysia" || !health.ready || health.mode!=="shadow" || health.live_enabled!==false ||
    health.environment!==process.env.POLYSIA_TEST_PROJECT || !/^polysia-(?:[a-z0-9]+-)*qa(?:-[a-z0-9]+)*$/.test(health.environment) || health.environment.startsWith("polysia-r-"))
  throw new Error("Set POLYSIA_TEST_PROJECT to the exact ready nontrading QA environment.");
// The release bundler handles Ajv's CommonJS validators. Build the same module once
// for Vite's native-ESM development server, including its format and Unicode helpers.
// Vite’s library build sets a default NODE_ENV. Keep the subsequent QA server in development mode.
process.env.NODE_ENV="development";
const validators=resolve("src/generated/validate.cjs");
const names=Object.keys(createRequire(import.meta.url)(validators));
const facade="virtual:polysia-guards";
const entry=resolve("src/generated/guard-entry.mjs");
await writeFile(entry,"export {"+names.join(",")+"} from './validate.cjs';");
const built=await build({configFile:false,logLevel:"warn",build:{write:false,minify:false,lib:{entry,formats:["es"]}}});
const guardCode=built[0].output.find(item=>item.type==="chunk").code;
const server=await createServer({
  plugins:[react(),{
    name:"polysia-qa-pages",
    enforce:"pre",
    resolveId(id){if(id.endsWith("/generated/validate.cjs"))return "\0"+facade},
    load(id){if(id==="\0"+facade)return guardCode},
    configureServer(vite) {
      vite.middlewares.use(async(req,res,next)=>{
        if(req.method!=="GET" || !req.headers.accept?.includes("text/html") || !req.url?.startsWith("/") || req.url.startsWith("//"))return next();
        try {
          const endpoint=new URL(req.url,target);
          if(endpoint.origin!==target.origin || endpoint.pathname.startsWith("/@") || endpoint.pathname.startsWith("/src/"))return next();
          const response=await fetch(endpoint,{redirect:"error",signal:AbortSignal.timeout(8000)});
          if(!response.headers.get("content-type")?.startsWith("text/html")){res.writeHead(response.status);res.end(await response.text());return}
          const html=(await response.text()).replace(/<link rel="stylesheet" href="\/ui\/workspace-[\w-]+\.css">/,"")
            .replace(/src="\/ui\/workspace-[\w-]+\.js"/,'src="/src/workspace.tsx"');
          res.writeHead(response.status,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"});
          res.end(await vite.transformIndexHtml(req.url,html));
        } catch(error){next(error)}
      });
    }
  }],
  server:{host:"127.0.0.1",port:Number(process.env.POLYSIA_UI_PORT||5173),strictPort:true,cors:false,
    proxy:Object.fromEntries(["/api/","/assets/","/health","/operations/backup","/ui/"].map(path=>[path,{target:target.origin}]))},
});
await server.listen();server.printUrls();

import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {once} from "node:events";
import {setTimeout as wait} from "node:timers/promises";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";
import {startRuntime} from "../../runtime/server.ts";
import type {HandView} from "../../src/modules/play/domain.ts";
import type {ReviewReport} from "../../src/modules/play/review.ts";

test("MCP exposes both actors and accepts an actual Bot sequence for public-prefix review",{timeout:60000},async()=>{
 const directory=mkdtempSync(join(tmpdir(),"both-actions-mcp-")),runtime=startRuntime({port:0,directory}),client=new Client({name:"both-actions",version:"1"});
 try{
  await once(runtime.server,"listening");
  const address=`http://127.0.0.1:${(runtime.server.address() as {port:number}).port}`;
  await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve("scripts/mcp.mjs")],env:{...Object.fromEntries(Object.entries(process.env).filter((e):e is [string,string]=>e[1]!==undefined)),RIVERLINE_RUNTIME:address},stderr:"pipe"}));
  async function call<T>(name:string,input:Record<string,unknown>={}):Promise<T>{for(let i=0;i<8;i++){const r=(await client.callTool({name,arguments:{workspaceId:"local",requestId:crypto.randomUUID(),expectedRevision:runtime.service.state.revision,...input}})).structuredContent as any;if(r.code==="REVISION_CONFLICT")continue;assert(r.ok,JSON.stringify(r));return r.data;}throw Error("busy workspace");}
  const tools=await client.listTools();assert((tools.tools.find(t=>t.name==="game_review_retry")!.inputSchema.properties as any).decision);
  let h=await call<HandView>("game_create",{players:2,botId:"hu-practical/1",positionMode:"fixed",fixedPosition:0});
  if(!h.complete)h=await call<HandView>("game_act",{handId:h.id,handRevision:h.revision,kind:"fold"});
  assert(h.complete);assert(h.events[0].actor!==h.hero);
  const before=await call<HandView>("game_review",{handId:h.id,decision:0});assert.equal(before.events.length,0);assert.equal(before.board.length,0);assert.equal(before.hero,h.hero);assert.deepEqual(before.heroCards,h.heroCards);
  let report:ReviewReport|undefined;
  for(let i=0;i<100;i++){report=await call<ReviewReport>("game_review_report",{handId:h.id});if(report.status==="completed")break;await wait(50);}
  assert.equal(report!.nodes.length,h.events.length);assert.equal(report!.nodes[0].actorRole,"bot");assert.equal(report!.actionCoverage,"all");
 }finally{await client.close();await runtime.close();assert(directory.startsWith(join(tmpdir(),"both-actions-mcp-")));rmSync(directory,{recursive:true,force:true});}
});

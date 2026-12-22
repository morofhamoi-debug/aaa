import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
const port=3217;
test('serves homepage, site config and health endpoint',async t=>{
 const child=spawn(process.execPath,['server.js'],{cwd:new URL('..',import.meta.url),env:{...process.env,PORT:String(port),NODE_ENV:'test'},stdio:'ignore'});
 t.after(()=>child.kill('SIGTERM'));
 let response;
 for(let i=0;i<30;i++){try{response=await fetch('http://127.0.0.1:'+port+'/healthz');break}catch{await delay(100)}}
 assert.ok(response,'server starts');assert.equal(response.status,200);assert.equal((await response.json()).app,'academy-of-champions');
 const home=await fetch('http://127.0.0.1:'+port+'/');assert.equal(home.status,200);assert.match(await home.text(),/Academy of Champions/);assert.equal(home.headers.get('x-content-type-options'),'nosniff');
 const config=await fetch('http://127.0.0.1:'+port+'/api/site-config');assert.equal(config.status,200);assert.equal((await config.json()).email,'');
 const missing=await fetch('http://127.0.0.1:'+port+'/missing');assert.equal(missing.status,404);
});

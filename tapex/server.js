import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 3000);
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

function send(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(data));
}
async function readBody(req) {
  const chunks=[]; let size=0;
  for await (const c of req) { size += c.length; if (size > 8192) throw new Error("BODY_TOO_LARGE"); chunks.push(c); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}
function verifyInitData(raw) {
  if (!BOT_TOKEN || !raw) return null;
  try {
    const p = new URLSearchParams(raw);
    const hash = p.get("hash"); const authDate = Number(p.get("auth_date") || 0);
    const now = Math.floor(Date.now()/1000);
    if (!hash || !authDate || now-authDate > 86400 || authDate > now+60) return null;
    const data = [...p.entries()].filter(([k])=>k!=="hash").sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+"="+v).join("\n");
    const secret = crypto.createHmac("sha256","WebAppData").update(BOT_TOKEN).digest();
    const calc = crypto.createHmac("sha256",secret).update(data).digest("hex");
    const a=Buffer.from(calc,"hex"), b=Buffer.from(hash,"hex");
    if (a.length!==b.length || !crypto.timingSafeEqual(a,b)) return null;
    const user = JSON.parse(p.get("user") || "null");
    return user && Number.isSafeInteger(Number(user.id)) ? user : null;
  } catch { return null; }
}
async function db(fn, args) {
  if (!SUPABASE_URL || !SERVICE_KEY) throw new Error("DATABASE_NOT_CONFIGURED");
  const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + fn, {
    method:"POST", headers:{ apikey:SERVICE_KEY, Authorization:"Bearer "+SERVICE_KEY, "Content-Type":"application/json" },
    body:JSON.stringify(args)
  });
  const body=await r.text();
  if (!r.ok) throw new Error("DATABASE_ERROR_"+r.status+": "+body.slice(0,300));
  return body ? JSON.parse(body) : null;
}
function mime(file) { return ({".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".webp":"image/webp"})[path.extname(file)] || "application/octet-stream"; }
function staticFile(req,res,url) {
  let name = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
  const file=path.resolve(PUBLIC,name);
  if (!file.startsWith(PUBLIC+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200,{"Content-Type":mime(file),"Cache-Control":file.endsWith("index.html")?"no-cache":"public, max-age=3600","X-Content-Type-Options":"nosniff"});
  fs.createReadStream(file).pipe(res);
}
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,"http://localhost");
  if (req.method==="GET" && url.pathname==="/api/health") return send(res,200,{ok:true,app:"TAPEX",database:Boolean(SUPABASE_URL&&SERVICE_KEY),telegram:Boolean(BOT_TOKEN)});
  if (url.pathname.startsWith("/api/")) {
    if (!["GET","POST"].includes(req.method)) return send(res,405,{error:"METHOD_NOT_ALLOWED"});
    const user=verifyInitData(req.headers["x-telegram-init-data"]);
    if (!user) return send(res,401,{error:BOT_TOKEN?"TELEGRAM_AUTH_REQUIRED":"BOT_TOKEN_NOT_CONFIGURED"});
    try {
      if (req.method==="GET" && url.pathname==="/api/me") {
        const player=await db("tapex_register_player",{p_telegram_id:Number(user.id),p_username:user.username||null,p_first_name:user.first_name||"Player",p_photo_url:user.photo_url||null});
        return send(res,200,{player});
      }
      if (req.method==="POST" && url.pathname==="/api/tap") {
        const body=await readBody(req); const taps=Math.max(1,Math.min(25,Math.floor(Number(body.taps)||1)));
        const result=await db("tapex_add_taps",{p_telegram_id:Number(user.id),p_taps:taps});
        return send(res,200,result);
      }
      return send(res,404,{error:"NOT_FOUND"});
    } catch(e) { console.error(e); return send(res,500,{error:"SERVER_ERROR",message:e.message==="DATABASE_NOT_CONFIGURED"?"Database is not configured":"Request failed"}); }
  }
  if (req.method==="GET") return staticFile(req,res,url);
  res.writeHead(405); res.end("Method not allowed");
});
server.listen(PORT,"0.0.0.0",()=>console.log("TAPEX server listening on "+PORT));

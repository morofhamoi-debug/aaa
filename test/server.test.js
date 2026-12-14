import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import crypto from "node:crypto";

let child;
let baseUrl;
const TEST_BOT_TOKEN = "dropzone-server-test-token";

function signedInitData() {
  const params = new URLSearchParams({ auth_date:String(Math.floor(Date.now()/1000)), query_id:"test-query", user:JSON.stringify({id:654321,first_name:"Server Test"}) });
  const checkString=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+"="+v).join("\n");
  const secret=crypto.createHmac("sha256","WebAppData").update(TEST_BOT_TOKEN).digest();
  params.set("hash",crypto.createHmac("sha256",secret).update(checkString).digest("hex"));
  return params.toString();
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

before(async () => {
  const port = await freePort();
  baseUrl = "http://127.0.0.1:" + port;
  child = spawn(process.execPath, ["tapex/server.js"], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), NODE_ENV: "test", SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "", TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET: "" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); });
  child.stderr.on("data", chunk => { output += chunk.toString(); });
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    if (child.exitCode !== null) throw new Error("Server exited during startup: " + output);
    try {
      const response = await fetch(baseUrl + "/api/health");
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error("Server did not become ready: " + output);
});

after(async () => {
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await new Promise(resolve => child.once("exit", resolve));
  }
});

test("health endpoint responds without exposing configuration secrets", async () => {
  const response = await fetch(baseUrl + "/api/health");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok:true, service:"dropzone", databaseConfigured:false, telegramConfigured:false });
});

test("homepage and static assets are served with safe headers", async () => {
  const response = await fetch(baseUrl + "/");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy") || "", /default-src 'self'/);
  assert.equal(response.headers.get("cache-control"), "no-cache");
  assert.match(await response.text(), /DROPZONE/);
});

test("public catalog falls back to explicitly marked demo offers without database credentials", async () => {
  const response = await fetch(baseUrl + "/api/market/offers");
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.demo, true);
  assert.ok(data.offers.length > 0);
  assert.ok(data.offers.every(offer => offer.demo === true));
});

test("private marketplace endpoints reject requests without Telegram initData", async () => {
  const response = await fetch(baseUrl + "/api/market/orders", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ offerId: "00000000-0000-4000-8000-000000000001" })
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "TELEGRAM_INIT_DATA_MISSING");
});

test("Telegram session endpoint explains when initData is missing", async () => {
  const response = await fetch(baseUrl + "/api/telegram/session");
  assert.equal(response.status, 401);
  const data = await response.json();
  assert.equal(data.reason, "INIT_DATA_MISSING");
  assert.equal(data.authenticated, false);
});

test("Telegram session endpoint accepts a valid signed initData", async () => {
  const response = await fetch(baseUrl + "/api/telegram/session", {
    headers: { "X-Telegram-Init-Data": signedInitData() }
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.authenticated, true);
  assert.equal(data.user.id, 654321);
});

test("webhook is closed when a secret is not configured", async () => {
  const response = await fetch(baseUrl + "/telegram/webhook", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}"
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "WEBHOOK_NOT_CONFIGURED");
});

test("static routes reject unsupported methods", async () => {
  const response = await fetch(baseUrl + "/", { method: "POST" });
  assert.equal(response.status, 405);
});

test("encoded traversal requests never expose environment files", async () => {
  const response = await fetch(baseUrl + "/%2e%2e/.env");
  const body = await response.text();
  assert.doesNotMatch(body, /SUPABASE_SERVICE_ROLE_KEY|TELEGRAM_BOT_TOKEN/);
  assert.doesNotMatch(body, /^PORT=/m);
});

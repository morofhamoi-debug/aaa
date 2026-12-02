import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ENV_FILE = path.join(ROOT, ".env");
if (fs.existsSync(ENV_FILE)) {
  for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^([\x22\x27])(.*)\1$/, "$2");
  }
}

const token = process.env.TELEGRAM_BOT_TOKEN;
const baseUrl = (process.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
if (!token || !baseUrl || !secret) {
  console.error("Set TELEGRAM_BOT_TOKEN, PUBLIC_BASE_URL and TELEGRAM_WEBHOOK_SECRET first.");
  process.exit(1);
}
const response = await fetch("https://api.telegram.org/bot" + token + "/setWebhook", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    url: baseUrl + "/telegram/webhook",
    secret_token: secret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: false
  })
});
const data = await response.json();
if (!response.ok || !data.ok) {
  console.error("Telegram setWebhook failed:", data);
  process.exit(1);
}
console.log("Telegram webhook configured:", baseUrl + "/telegram/webhook");
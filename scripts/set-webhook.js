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
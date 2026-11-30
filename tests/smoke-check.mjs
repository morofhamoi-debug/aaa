import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import { verifyTelegramInitData, parseFighterCharacteristics, normalizeFighterPayload, slugify, isTelegramChannelMember } from "../server.js";

function signedInitData(botToken, user, timestamp = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams();
  params.set("auth_date", String(timestamp));
  params.set("user", JSON.stringify(user));
  const pairs = [];
  for (const [key, value] of params.entries()) pairs.push(key + "=" + value);
  pairs.sort();
  const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = crypto.createHmac("sha256", secret).update(pairs.join("\n")).digest("hex");
  params.set("hash", hash);
  return params.toString();
}

test("fighter column parser reads values in the agreed order", () => {
  const result = parseFighterCharacteristics([
    "Рахман Абдулазизов", "172", "66", "28", "178", "Правша", "14", "3", "0"
  ].join("\n"));
  assert.equal(result.full_name, "Рахман Абдулазизов");
  assert.equal(result.height_cm, 172);
  assert.equal(result.weight_kg, 66);
  assert.equal(result.age_years, 28);
  assert.equal(result.reach_cm, 178);
  assert.equal(result.stance, "Правша");
  assert.equal(result.wins, 14);
  assert.equal(result.losses, 3);
  assert.equal(result.draws, 0);
});

test("fighter parser preserves optional blank reach and stance lines", () => {
  const result = parseFighterCharacteristics([
    "Test Fighter", "180", "77", "29", "", "", "12", "2", "1"
  ].join("\n"));
  assert.equal(result.reach_cm, null);
  assert.equal(result.stance, null);
  assert.equal(result.wins, 12);
});

test("fighter parser rejects invalid data", () => {
  assert.throws(() => parseFighterCharacteristics("Test Fighter\n999\n66\n28\n178\nSouthpaw\n10\n2\n0"));
  assert.throws(() => parseFighterCharacteristics("Test Fighter\n172\n66\n17\n178\nSouthpaw\n10\n2\n0"));
});

test("tournament slug is URL-safe", () => {
  assert.equal(slugify("UFC Fight Night: Москва"), "ufc-fight-night-moskva");
});

test("Telegram documentation signature example validates", () => {
  const token = "5768337691:AAH5YkoiEuPk8-FZa32hStHTqXiLPtAEhx8";
  const initData = "query_id=AAHdF6IQAAAAAN0XohDhrOrc&user=%7B%22id%22%3A279058397%2C%22first_name%22%3A%22Vladislav%22%2C%22last_name%22%3A%22Kibenko%22%2C%22username%22%3A%22vdkfrost%22%2C%22language_code%22%3A%22ru%22%2C%22is_premium%22%3Atrue%7D&auth_date=1662771648&hash=c501b71e775f74ce10e377dea85a7ea24ecd640b223ea86dfe453e0eaed2e2b2";
  const user = verifyTelegramInitData(initData, token, {
    now: (1662771648 + 120) * 1000,
    maxAgeSeconds: 300
  });
  assert.equal(user.id, "279058397");
  assert.equal(user.first_name, "Vladislav");
});

test("Telegram initData verifies a correctly signed user payload", () => {
  const token = "123456:test-token";
  const initData = signedInitData(token, { id: 7800810111, first_name: "Owner", username: "owner" });
  const user = verifyTelegramInitData(initData, token);
  assert.equal(user.id, "7800810111");
  assert.equal(user.first_name, "Owner");
});

test("Telegram initData rejects a modified payload", () => {
  const token = "123456:test-token";
  const initData = signedInitData(token, { id: 12345, first_name: "Test" }).replace("Test", "Other");
  assert.throws(() => verifyTelegramInitData(initData, token));
});

test("Telegram initData rejects an expired payload", () => {
  const token = "123456:test-token";
  const old = Math.floor(Date.now() / 1000) - 90000;
  const initData = signedInitData(token, { id: 12345, first_name: "Test" }, old);
  assert.throws(() => verifyTelegramInitData(initData, token));
});

test("structured fighter profile accepts all extended fields", () => {
  const result = normalizeFighterPayload({
    full_name: "Тестовый Боец",
    nickname: "The Test",
    age_years: "29",
    height_cm: "181",
    weight_kg: "77.5",
    reach_cm: "188",
    stance: "Правша",
    wins: "20",
    losses: "3",
    draws: "1",
    ko_wins: "8",
    submission_wins: "5",
    nationality: "Россия",
    city: "Краснодар",
    weight_class: "Полусредний вес",
    organization: "UFC",
    bio: "Профессиональный боец.",
    extra_info: "Тренировочный зал и достижения."
  });
  assert.equal(result.full_name, "Тестовый Боец");
  assert.equal(result.weight_kg, 77.5);
  assert.equal(result.ko_wins, 8);
  assert.equal(result.submission_wins, 5);
  assert.equal(result.city, "Краснодар");
  assert.equal(result.weight_class, "Полусредний вес");
  assert.equal(result.organization, "UFC");
});

test("fighter profile rejects finish counts above total wins", () => {
  assert.throws(() => normalizeFighterPayload({
    full_name: "Test Fighter",
    wins: 10,
    losses: 1,
    draws: 0,
    ko_wins: 7,
    submission_wins: 4
  }), /не могут превышать/);
});

test("fighter profile rejects invalid physical values", () => {
  assert.throws(() => normalizeFighterPayload({
    full_name: "Test Fighter", wins: 0, losses: 0, draws: 0,
    ko_wins: 0, submission_wins: 0, weight_kg: 15
  }));
});

test("legacy fighter text is still accepted by the structured normalizer", () => {
  const result = normalizeFighterPayload({
    characteristics_text: "Тестовый Боец\n180\n77\n29\n182\nПравша\n12\n2\n0",
    nationality: "Россия",
    city: "Москва",
    organization: "UFC"
  });
  assert.equal(result.full_name, "Тестовый Боец");
  assert.equal(result.wins, 12);
  assert.equal(result.city, "Москва");
});

test("admin add-fight button calls the declared fight wizard", async () => {
  const appSource = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.ok(appSource.includes("async function fightWizard("), "fightWizard must be declared");
  assert.ok(
    appSource.includes('document.getElementById("addFight")?.addEventListener("click",()=>fightWizard(event.id,fights.length+1));'),
    "the Add fight button must call the declared fightWizard"
  );
});


test("ROUND forecast checkout and access UI use fighter selection and Telegram Stars", async () => {
  const appSource = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  const indexSource = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(appSource.includes('id="fcWinner"'), "forecast winner must be selected from a fight's two fighters");
  assert.ok(appSource.includes("winner_fighter_id:document.getElementById(\"fcWinner\").value"), "the selected fighter ID must be submitted");
  assert.ok(appSource.includes('modalField("Цена, ⭐","fcPriceStars"'), "forecast price must be in Telegram Stars");
  assert.ok(appSource.includes("forecast-blur-wrap"), "unbought forecasts must be visually obscured");
  assert.ok(appSource.includes("forecast-owned"), "purchased forecasts must have an owned state");
  assert.ok(appSource.includes('api("/api/my-forecasts")'), "buyers must be able to restore purchases");
  assert.ok(indexSource.includes('data-page="access"'), "My forecasts must have a navigation entry");
});

test("ROUND server validates Telegram Stars payments and protects forecast text", async () => {
  const serverSource = await readFile(new URL("../server.js", import.meta.url), "utf8");
  assert.ok(serverSource.includes('currency: "XTR"'), "invoice currency must be Telegram Stars");
  assert.ok(serverSource.includes('update.pre_checkout_query'), "pre-checkout must be validated");
  assert.ok(serverSource.includes('update.message?.successful_payment'), "access must only follow a successful payment");
  assert.ok(serverSource.includes('telegram_payment_charge_id'), "Telegram charge IDs must be recorded idempotently");
  assert.ok(serverSource.includes('app.get("/api/my-forecasts"'), "paid entitlements must be recoverable");
  assert.ok(serverSource.includes('app.post("/api/telegram/webhook"'), "the payment webhook must exist");
  assert.ok(serverSource.includes('const publicForecastCols = "id,title,price_stars,teaser,status,result_status,published_at"'), "public fight lists must not include winner or full analysis");
  assert.ok(serverSource.includes('app.delete("/api/admin/tournaments/:id"'), "tournaments must be deletable");
  assert.ok(serverSource.includes('app.delete("/api/admin/fights/:id"'), "fights must be deletable");
  assert.ok(serverSource.includes('app.delete("/api/admin/forecasts/:id"'), "forecasts must be deletable or safely archived");
  assert.ok(serverSource.includes("if (Array.isArray(purchases) && purchases.length)"), "paid content must be archived, not destroyed");
});


test("ROUND Stars orders lock atomically before Telegram can charge", async () => {
  const serverSource = await readFile(new URL("../server.js", import.meta.url), "utf8");
  assert.ok(serverSource.includes('status: "in.(pending,checkout,paid)"'), "active orders must include checkout locks");
  assert.ok(serverSource.includes('status: "eq.pending"\n      }, { status: "checkout"'), "pre-checkout must atomically claim a pending order");
  assert.ok(serverSource.includes('status: "eq.checkout"'), "successful payment must settle only a claimed order");
  assert.ok(serverSource.includes("PAYMENT_WEBHOOK_READY"), "invoice generation must wait for an operational webhook");
  assert.ok(serverSource.includes('req.body?.terms_accepted !== true'), "terms acceptance must be validated server-side");
  assert.ok(serverSource.includes("terms_accepted_at"), "terms acceptance timestamp must be recorded");
});


test("ROUND opens the native Telegram Stars invoice directly after terms acceptance", async () => {
  const appSource = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.ok(appSource.includes('const terms=document.getElementById("purchaseTerms")'), "the terms checkbox must be part of the locked forecast screen");
  assert.ok(appSource.includes('terms?.addEventListener("change",()=>{if(payButton)payButton.disabled=!terms.checked||!state.paymentsEnabled;})'), "payment must stay disabled until terms are accepted");
  assert.ok(appSource.includes('payButton?.addEventListener("click",event=>buyForecast(id,event.currentTarget))'), "the pay action must start invoice creation directly");
  assert.ok(appSource.includes('document.querySelectorAll(".forecast-buy").forEach(button=>button.addEventListener("click",()=>openForecast(button.dataset.id)))'), "the fight-card action must open the forecast and its terms");
  assert.ok(appSource.includes("tg.openInvoice(invoice.invoice_url"), "the native Telegram invoice must be opened");
  assert.ok(appSource.includes('body:{terms_accepted:true}'), "the accepted terms must be recorded server-side");
  assert.ok(appSource.includes('if (!document.getElementById("purchaseTerms")?.checked)'), "the client must refuse checkout without terms acceptance");
  assert.ok(!appSource.includes('showModal("Подтверждение покупки"'), "no second in-app confirmation screen should appear");
});


test("ROUND fighter matchup hides red and blue corner labels", async () => {
  const appSource = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.ok(!/красный угол|синий угол/i.test(appSource), "corner labels must not appear in the interface");
  assert.ok(appSource.includes('const fighterStep = step === 0 ? "первого" : "второго";'), "fighter selection must still distinguish the two participants");
});

test("required Telegram channel membership accepts only active members and admins", () => {
  assert.equal(isTelegramChannelMember({ status: "creator" }), true);
  assert.equal(isTelegramChannelMember({ status: "administrator" }), true);
  assert.equal(isTelegramChannelMember({ status: "member" }), true);
  assert.equal(isTelegramChannelMember({ status: "restricted", is_member: true }), true);
  assert.equal(isTelegramChannelMember({ status: "restricted", is_member: false }), false);
  assert.equal(isTelegramChannelMember({ status: "left" }), false);
  assert.equal(isTelegramChannelMember({ status: "kicked" }), false);
  assert.equal(isTelegramChannelMember(null), false);
});

test("ROUND channel subscription is checked before all data API routes", async () => {
  const serverSource = await readFile(new URL("../server.js", import.meta.url), "utf8");
  const frontendSource = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.ok(serverSource.includes('app.get("/api/subscription/status"'), "the Mini App must have a signed subscription-status endpoint");
  assert.ok(serverSource.includes('app.use("/api", asyncRoute(async (req, res, next) => {'), "all data routes must pass the server-side subscription gate");
  assert.ok(serverSource.includes('telegramApi("getChatMember"'), "membership must be verified with Telegram Bot API");
  assert.ok(serverSource.includes('"SUBSCRIPTION_REQUIRED"'), "unsubscribed API calls must be denied");
  assert.ok(frontendSource.includes('renderSubscriptionGate()'), "the Mini App must show the subscription page before the main app");
  assert.ok(frontendSource.includes('api("/api/subscription/status")'), "the subscribe screen must support a live re-check");
});

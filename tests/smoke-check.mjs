import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { verifyTelegramInitData, parseFighterCharacteristics, slugify } from "../server.js";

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

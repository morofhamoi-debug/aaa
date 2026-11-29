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

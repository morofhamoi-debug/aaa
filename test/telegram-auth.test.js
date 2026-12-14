import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { validateTelegramInitData } from "../tapex/telegram-auth.js";

const BOT_TOKEN = "dropzone-auth-test-token";
const NOW = 1_800_000_000;

function createInitData({ user = { id: 123456, first_name: "Test" }, authDate = NOW, extra = {} } = {}) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    query_id: "AAE-test-query",
    user: JSON.stringify(user),
    ...extra
  });
  const checkString = [...params.entries()]
    .sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key,value]) => key + "=" + value)
    .join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  const hash = crypto.createHmac("sha256", secret).update(checkString).digest("hex");
  params.set("hash", hash);
  return params.toString();
}

test("accepts a valid signed Telegram Mini App initData", () => {
  const result = validateTelegramInitData(createInitData(), BOT_TOKEN, NOW);
  assert.equal(result.ok, true);
  assert.equal(result.reason, "OK");
  assert.equal(result.user.id, 123456);
});

test("rejects missing data and missing bot token with explicit reasons", () => {
  assert.equal(validateTelegramInitData("", BOT_TOKEN, NOW).reason, "INIT_DATA_MISSING");
  assert.equal(validateTelegramInitData(createInitData(), "", NOW).reason, "BOT_NOT_CONFIGURED");
});

test("rejects tampered payload and invalid signatures", () => {
  const valid = createInitData();
  const tampered = valid.replace("Test", "Evil");
  const result = validateTelegramInitData(tampered, BOT_TOKEN, NOW);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "SIGNATURE_INVALID");
});

test("rejects expired authentication data", () => {
  const expired = createInitData({ authDate: NOW - 86401 });
  assert.equal(validateTelegramInitData(expired, BOT_TOKEN, NOW).reason, "INIT_DATA_EXPIRED");
});

test("rejects duplicate parameters and malformed user data", () => {
  const duplicate = createInitData() + "&auth_date=" + NOW;
  assert.equal(validateTelegramInitData(duplicate, BOT_TOKEN, NOW).reason, "DUPLICATE_FIELD");

  const noUser = createInitData({ user: null });
  assert.equal(validateTelegramInitData(noUser, BOT_TOKEN, NOW).reason, "USER_INVALID");
});

test("rejects timestamps too far in the future and oversized payloads", () => {
  const future = createInitData({ authDate: NOW + 61 });
  assert.equal(validateTelegramInitData(future, BOT_TOKEN, NOW).reason, "AUTH_DATE_IN_FUTURE");
  assert.equal(validateTelegramInitData("x".repeat(9000), BOT_TOKEN, NOW).reason, "INIT_DATA_TOO_LARGE");
});

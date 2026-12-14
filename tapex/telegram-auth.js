import crypto from "node:crypto";

const MAX_INIT_DATA_BYTES = 8192;
const MAX_AUTH_AGE_SECONDS = 24 * 60 * 60;
const MAX_FUTURE_SKEW_SECONDS = 60;

export function validateTelegramInitData(initData, botToken, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!botToken) return { ok: false, reason: "BOT_NOT_CONFIGURED" };
  if (typeof initData !== "string" || initData.trim() === "") {
    return { ok: false, reason: "INIT_DATA_MISSING" };
  }
  if (Buffer.byteLength(initData, "utf8") > MAX_INIT_DATA_BYTES) {
    return { ok: false, reason: "INIT_DATA_TOO_LARGE" };
  }

  try {
    const params = new URLSearchParams(initData);
    const entries = [...params.entries()];
    const seen = new Set();

    for (const [key] of entries) {
      if (seen.has(key)) return { ok: false, reason: "DUPLICATE_FIELD" };
      seen.add(key);
    }

    const receivedHash = params.get("hash") || "";
    if (!/^[a-f0-9]{64}$/i.test(receivedHash)) {
      return { ok: false, reason: "HASH_INVALID" };
    }

    const authDate = Number(params.get("auth_date"));
    if (!Number.isSafeInteger(authDate) || authDate <= 0) {
      return { ok: false, reason: "AUTH_DATE_INVALID" };
    }
    if (authDate > nowSeconds + MAX_FUTURE_SKEW_SECONDS) {
      return { ok: false, reason: "AUTH_DATE_IN_FUTURE" };
    }
    if (nowSeconds - authDate > MAX_AUTH_AGE_SECONDS) {
      return { ok: false, reason: "INIT_DATA_EXPIRED" };
    }

    const rawUser = params.get("user");
    if (!rawUser) return { ok: false, reason: "USER_MISSING" };

    let user;
    try {
      user = JSON.parse(rawUser);
    } catch {
      return { ok: false, reason: "USER_INVALID" };
    }
    const userId = Number(user && user.id);
    if (!user || !Number.isSafeInteger(userId) || userId <= 0) {
      return { ok: false, reason: "USER_INVALID" };
    }

    // Telegram's bot-token validation algorithm excludes hash only.
    // Keep every other field (including signature, when present) in the check string.
    const checkString = entries
      .filter(([key]) => key !== "hash")
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, value]) => key + "=" + value)
      .join("\n");

    const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
    const expectedHash = crypto.createHmac("sha256", secret).update(checkString).digest();
    const suppliedHash = Buffer.from(receivedHash, "hex");

    if (suppliedHash.length !== expectedHash.length || !crypto.timingSafeEqual(suppliedHash, expectedHash)) {
      return { ok: false, reason: "SIGNATURE_INVALID" };
    }

    return {
      ok: true,
      reason: "OK",
      user: { ...user, id: userId },
      authDate
    };
  } catch {
    return { ok: false, reason: "INIT_DATA_MALFORMED" };
  }
}

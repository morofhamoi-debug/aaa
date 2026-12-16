import crypto from 'node:crypto';

// Validate Telegram Mini App initData on the server. Never trust initDataUnsafe.
export function validateTelegramInitData(initData, botToken, maxAgeSeconds = 86400) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  const authDate = Number(params.get('auth_date'));
  const now = Date.now() / 1000;
  if (!hash || !Number.isFinite(authDate)) return null;
  if (authDate > now + 30 || now - authDate > maxAgeSeconds) return null;
  params.delete('hash');
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calculated = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  const actual = Buffer.from(calculated, 'hex');
  const supplied = Buffer.from(hash, 'hex');
  if (actual.length !== supplied.length || !crypto.timingSafeEqual(actual, supplied)) return null;
  try {
    const user = JSON.parse(params.get('user') || 'null');
    return user && Number.isSafeInteger(Number(user.id)) && Number(user.id) > 0 ? user : null;
  } catch {
    return null;
  }
}

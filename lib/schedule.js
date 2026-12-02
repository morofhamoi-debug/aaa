const DEFAULT_OPEN = "10:30";
const DEFAULT_CLOSE = "20:00";
const DEFAULT_DURATION = 60;
const DEFAULT_STEP = 60;

function toMinutes(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ""));
  if (!match) throw new Error("Invalid time. Expected HH:MM.");
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function generateSlots(date, options = {}) {
  if (!isValidDate(date)) throw new Error("Invalid date. Expected YYYY-MM-DD.");
  const open = toMinutes(options.openTime || DEFAULT_OPEN);
  const close = toMinutes(options.closeTime || DEFAULT_CLOSE);
  const duration = Number(options.durationMinutes || DEFAULT_DURATION);
  const step = Number(options.stepMinutes || DEFAULT_STEP);
  if (!Number.isInteger(duration) || duration <= 0 || !Number.isInteger(step) || step <= 0 || close <= open) {
    throw new Error("Invalid schedule configuration.");
  }
  const slots = [];
  for (let start = open; start + duration <= close; start += step) {
    const end = start + duration;
    slots.push({
      date,
      time: String(Math.floor(start / 60)).padStart(2, "0") + ":" + String(start % 60).padStart(2, "0"),
      endTime: String(Math.floor(end / 60)).padStart(2, "0") + ":" + String(end % 60).padStart(2, "0")
    });
  }
  return slots;
}

export function localDateTimeToIso(date, time, timeZone = "Europe/Moscow") {
  if (!isValidDate(date)) throw new Error("Invalid date.");
  const minutes = toMinutes(time);
  const [year, month, day] = date.split("-").map(Number);
  const targetUtc = Date.UTC(year, month - 1, day, Math.floor(minutes / 60), minutes % 60);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  });
  let guess = targetUtc;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map(part => [part.type, part.value]));
    const representedUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    const difference = representedUtc - targetUtc;
    if (difference === 0) break;
    guess -= difference;
  }
  return new Date(guess).toISOString();
}

export function isAllowedSlot(date, time, options = {}) {
  return generateSlots(date, options).some(slot => slot.time === time);
}

export const scheduleDefaults = Object.freeze({
  openTime: DEFAULT_OPEN, closeTime: DEFAULT_CLOSE, durationMinutes: DEFAULT_DURATION, stepMinutes: DEFAULT_STEP
});
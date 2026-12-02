import test from "node:test";
import assert from "node:assert/strict";
import { generateSlots, isAllowedSlot, localDateTimeToIso } from "../lib/schedule.js";

test("PRIME opens at 10:30 and creates hourly one-hour slots", () => {
  const slots = generateSlots("2026-12-03");
  assert.equal(slots[0].time, "10:30");
  assert.equal(slots[0].endTime, "11:30");
  assert.equal(slots.length, 9);
  assert.equal(slots.at(-1).time, "18:30");
  assert.equal(slots.at(-1).endTime, "19:30");
});

test("slots extending beyond 20:00 are excluded", () => {
  assert.equal(isAllowedSlot("2026-12-03", "19:30"), false);
  assert.equal(isAllowedSlot("2026-12-03", "19:00"), false);
  assert.equal(isAllowedSlot("2026-12-03", "18:30"), true);
});

test("invalid dates and times are rejected", () => {
  assert.throws(() => generateSlots("2026-02-30"));
  assert.equal(isAllowedSlot("2026-12-03", "10:00"), false);
});

test("Moscow local time converts to UTC correctly", () => {
  assert.equal(localDateTimeToIso("2026-12-03", "10:30", "Europe/Moscow"), "2026-12-03T07:30:00.000Z");
});
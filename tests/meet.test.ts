import { describe, expect, it } from "vitest";
import { dateLabelHi, meetDates, meetSummary, timeLabel, validateMeet } from "@/lib/meet";

const today = "2026-12-13";
const base = { name: "Dr. Test", clinic: "Om Clinic", phone: "+91 98765 43210", date: "2026-12-14", slot: "evening", time: "18:00", place: "clinic", note: "" };

describe("/meet booking", () => {
  it("offers 14 days from today", () => {
    const d = meetDates(today);
    expect(d).toHaveLength(14);
    expect(d[0]).toBe(today);
    expect(d[13]).toBe("2026-12-26");
  });
  it("labels", () => {
    expect(timeLabel("09:00")).toBe("9 AM");
    expect(timeLabel("12:00")).toBe("12 PM");
    expect(timeLabel("18:00")).toBe("6 PM");
    expect(dateLabelHi(today, today)).toBe("आज");
    expect(dateLabelHi("2026-12-14", today)).toBe("कल");
  });
  it("accepts a good request and cleans the phone", () => {
    const r = validateMeet(base, today, "20:00");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.phone).toBe("9876543210");
      expect(meetSummary(r.value, today)).toContain("कल");
    }
  });
  it("refuses bad input", () => {
    expect(validateMeet({ ...base, phone: "12345" }, today).ok).toBe(false);
    expect(validateMeet({ ...base, date: "2027-03-01" }, today).ok).toBe(false);
    expect(validateMeet({ ...base, slot: "night" }, today).ok).toBe(false);
    expect(validateMeet({ ...base, time: "09:00" }, today).ok).toBe(false); // not an evening time
    expect(validateMeet({ ...base, name: "x" }, today).ok).toBe(false);
  });
  it("refuses times already gone today", () => {
    expect(validateMeet({ ...base, date: today, time: "18:00" }, today, "19:30").ok).toBe(false);
    expect(validateMeet({ ...base, date: today, time: "20:00" }, today, "19:30").ok).toBe(true);
    expect(validateMeet({ ...base, date: today, slot: "morning", time: "" }, today, "13:00").ok).toBe(false);
  });
});

// /meet: doctor picks a day and a time to meet the Clinic Easy founders (from the invitation card).
// Client-safe: no secrets. Validation is shared by the form and the server action.
import { addDays, todayIST } from "@/lib/dates";

export type Slot = "morning" | "afternoon" | "evening";
export type Place = "clinic" | "call" | "video";

export const SLOTS: { id: Slot; hi: string; en: string; range: string; times: string[] }[] = [
  { id: "morning", hi: "सुबह", en: "Morning", range: "8–12", times: ["08:00", "09:00", "10:00", "11:00"] },
  { id: "afternoon", hi: "दोपहर", en: "Afternoon", range: "12–4", times: ["12:00", "13:00", "14:00", "15:00"] },
  { id: "evening", hi: "शाम", en: "Evening", range: "4–9", times: ["16:00", "17:00", "18:00", "19:00", "20:00"] },
];

export const PLACES: { id: Place; hi: string; en: string }[] = [
  { id: "clinic", hi: "🏥 मेरी clinic पर आइए", en: "🏥 Visit my clinic" },
  { id: "call", hi: "📞 फ़ोन कॉल", en: "📞 Phone call" },
  { id: "video", hi: "🎥 वीडियो कॉल", en: "🎥 Video call" },
];

/** How many days ahead a doctor can book (today included). */
export const MEET_DAYS = 14;

export function meetDates(today: string = todayIST()): string[] {
  return Array.from({ length: MEET_DAYS }, (_, i) => addDays(today, i));
}

/** "10:00" → "10 AM", "13:00" → "1 PM". */
export function timeLabel(t: string): string {
  const h = Number(t.slice(0, 2));
  const m = t.slice(3, 5);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m === "00" ? "" : ":" + m} ${h < 12 ? "AM" : "PM"}`;
}

const WEEK_HI = ["रवि", "सोम", "मंगल", "बुध", "गुरु", "शुक्र", "शनि"];
const MONTH_HI = ["जन", "फ़र", "मार्च", "अप्रै", "मई", "जून", "जुला", "अग", "सित", "अक्टू", "नव", "दिस"];

export function dateLabelHi(date: string, today: string = todayIST()): string {
  if (date === today) return "आज";
  if (date === addDays(today, 1)) return "कल";
  const d = new Date(date + "T00:00:00Z");
  return `${WEEK_HI[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTH_HI[d.getUTCMonth()]}`;
}

export type MeetInput = {
  name: string;
  clinic: string;
  phone: string;
  date: string;
  slot: string;
  time: string;
  place: string;
  note: string;
};

export type MeetClean = {
  name: string;
  clinic: string | null;
  phone: string;
  meet_date: string;
  slot: Slot;
  meet_time: string | null;
  place: Place;
  note: string | null;
};

const oneLine = (s: unknown, max: number) =>
  String(s ?? "")
    .replace(/[\u0000-\u001f\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** Returns the cleaned request, or an error key. Times must sit inside the chosen slot; past times today are refused. */
export function validateMeet(
  raw: Partial<MeetInput>,
  today: string = todayIST(),
  nowTime = "00:00",
): { ok: true; value: MeetClean } | { ok: false; error: "name" | "phone" | "date" | "slot" | "time" } {
  const name = oneLine(raw.name, 80);
  if (name.length < 2) return { ok: false, error: "name" };
  let phone = String(raw.phone ?? "").replace(/\D/g, "");
  if (phone.length === 12 && phone.startsWith("91")) phone = phone.slice(2);
  if (phone.length === 11 && phone.startsWith("0")) phone = phone.slice(1);
  if (!/^[6-9]\d{9}$/.test(phone)) return { ok: false, error: "phone" };
  const date = String(raw.date ?? "");
  if (!meetDates(today).includes(date)) return { ok: false, error: "date" };
  const slot = SLOTS.find((s) => s.id === raw.slot);
  if (!slot) return { ok: false, error: "slot" };
  const time = String(raw.time ?? "");
  if (time && !slot.times.includes(time)) return { ok: false, error: "time" };
  if (date === today) {
    const last = time || slot.times[slot.times.length - 1];
    if (last <= nowTime) return { ok: false, error: time ? "time" : "slot" };
  }
  const place = PLACES.find((p) => p.id === raw.place)?.id ?? "clinic";
  return {
    ok: true,
    value: {
      name,
      clinic: oneLine(raw.clinic, 100) || null,
      phone,
      meet_date: date,
      slot: slot.id,
      meet_time: time || null,
      place,
      note: oneLine(raw.note, 300) || null,
    },
  };
}

/** Text the founders receive (Telegram) and the doctor's own confirmation on WhatsApp. */
export function meetSummary(m: MeetClean, today: string = todayIST()): string {
  const slot = SLOTS.find((s) => s.id === m.slot)!;
  const when = `${dateLabelHi(m.meet_date, today)} (${m.meet_date}) · ${slot.hi}${m.meet_time ? " " + timeLabel(m.meet_time) : ` (${slot.range})`}`;
  const place = PLACES.find((p) => p.id === m.place)!.hi;
  return [
    `🗓 नई मीटिंग: ${m.name}${m.clinic ? ` (${m.clinic})` : ""}`,
    `⏰ ${when}`,
    `📍 ${place}`,
    `📱 +91 ${m.phone}`,
    m.note ? `📝 ${m.note}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

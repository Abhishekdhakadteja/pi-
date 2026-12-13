"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { PLACES, SLOTS, timeLabel, type Place, type Slot } from "@/lib/meet";
import { nowTimeIST } from "@/lib/dates";
import { waLink } from "@/lib/whatsapp";
import { requestMeeting, type MeetResult } from "./actions";

const ERR: Record<string, string> = {
  name: "अपना नाम लिखें।",
  phone: "10 अंकों का मोबाइल नंबर लिखें।",
  date: "दिन चुनें।",
  slot: "सुबह, दोपहर या शाम चुनें (आज का यह समय निकल चुका है तो दूसरा चुनें)।",
  time: "यह समय निकल चुका है, दूसरा चुनें।",
  busy: "आज बहुत बार कोशिश हुई। कृपया नीचे WhatsApp बटन से समय भेज दें।",
  server: "अभी सेव नहीं हुआ। कृपया नीचे WhatsApp बटन से समय भेज दें।",
};

const chip = (on: boolean) =>
  `rounded-xl border px-3 py-2 text-sm font-semibold transition ${
    on ? "border-amber-300 bg-amber-300 text-slate-900" : "border-white/20 bg-white/5 text-white hover:bg-white/10"
  }`;

export function MeetForm(props: { dates: { d: string; label: string }[]; today: string; name: string; clinic: string; refTag: string | null }) {
  const [name, setName] = useState(props.name);
  const [clinic, setClinic] = useState(props.clinic);
  const [phone, setPhone] = useState("");
  const [date, setDate] = useState(props.dates[0]?.d ?? "");
  const [slot, setSlot] = useState<Slot | "">("");
  const [time, setTime] = useState("");
  const [place, setPlace] = useState<Place>("clinic");
  const [note, setNote] = useState("");
  const [res, setRes] = useState<MeetResult | null>(null);
  const [pending, start] = useTransition();

  const now = nowTimeIST();
  const isToday = date === props.today;
  const past = (t: string) => isToday && t <= now;
  const draft = `नमस्ते, मैं ${name || "Dr. ___"}${clinic ? ` (${clinic})` : ""}। Clinic Easy टीम से मिलना है: ${
    props.dates.find((x) => x.d === date)?.label ?? date
  }, ${SLOTS.find((s) => s.id === slot)?.hi ?? "___"}${time ? " " + timeLabel(time) : ""}। ${PLACES.find((p) => p.id === place)?.hi ?? ""}`;

  if (res?.ok) {
    return (
      <div className="rounded-3xl border border-emerald-300/40 bg-emerald-400/10 p-5 text-white" data-testid="meet-done">
        <div className="text-2xl font-extrabold">✅ समय पक्का हो गया</div>
        <pre className="mt-3 whitespace-pre-wrap font-sans text-white/85">{res.summary}</pre>
        <p className="mt-3 text-white/75">
          {res.notified ? "टीम को सूचना पहुँच गई है।" : "टीम को सूचना जा रही है।"} समय से पहले हम आपको इसी नंबर पर कॉल/WhatsApp करेंगे।
        </p>
        <a href={waLink(res.summary)} className="mt-4 inline-block rounded-xl bg-[#25D366] px-4 py-3 font-bold text-slate-900">
          WhatsApp पर भी भेजें
        </a>
        <Link href="/webinar" className="ml-2 mt-4 inline-block rounded-xl border border-white/20 px-4 py-3 font-bold text-white">
          🎬 तब तक डेमो देखें
        </Link>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-5 rounded-3xl border border-white/15 bg-white/5 p-5 text-white"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => setRes(await requestMeeting({ name, clinic, phone, date, slot, time, place, note, ref: props.refTag })));
      }}
    >
      <div>
        <div className="mb-2 font-bold">1. कौन सा दिन?</div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {props.dates.map((x) => (
            <button type="button" key={x.d} className={`${chip(date === x.d)} shrink-0`} onClick={() => { setDate(x.d); setTime(""); }}>
              {x.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-2 font-bold">2. कब मिलना ठीक रहेगा?</div>
        <div className="grid grid-cols-3 gap-2">
          {SLOTS.map((s) => {
            const gone = s.times.every(past);
            return (
              <button type="button" key={s.id} disabled={gone} className={`${chip(slot === s.id)} disabled:opacity-30`} onClick={() => { setSlot(s.id); setTime(""); }}>
                {s.hi}
                <span className="block text-xs font-normal opacity-75">{s.range}</span>
              </button>
            );
          })}
        </div>
        {slot && (
          <div className="mt-3 flex flex-wrap gap-2" data-testid="meet-times">
            <span className="w-full text-sm text-white/70">पक्का समय (चाहें तो):</span>
            {SLOTS.find((s) => s.id === slot)!.times.map((t) => (
              <button type="button" key={t} disabled={past(t)} className={`${chip(time === t)} disabled:opacity-30`} onClick={() => setTime(time === t ? "" : t)}>
                {timeLabel(t)}
              </button>
            ))}
          </div>
        )}
      </div>

      <div>
        <div className="mb-2 font-bold">3. कैसे मिलें?</div>
        <div className="flex flex-wrap gap-2">
          {PLACES.map((p) => (
            <button type="button" key={p.id} className={chip(place === p.id)} onClick={() => setPlace(p.id)}>
              {p.hi}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3">
        <div className="font-bold">4. आपकी जानकारी</div>
        <input className="rounded-xl border border-white/20 bg-white/10 px-3 py-3 text-white placeholder:text-white/40" placeholder="नाम (Dr. ...)" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} />
        <input className="rounded-xl border border-white/20 bg-white/10 px-3 py-3 text-white placeholder:text-white/40" placeholder="Clinic का नाम (optional)" value={clinic} onChange={(e) => setClinic(e.target.value)} maxLength={100} />
        <input className="rounded-xl border border-white/20 bg-white/10 px-3 py-3 text-white placeholder:text-white/40" placeholder="मोबाइल नंबर" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} required />
        <input className="rounded-xl border border-white/20 bg-white/10 px-3 py-3 text-white placeholder:text-white/40" placeholder="कुछ कहना हो (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      </div>

      {res && !res.ok && <p className="rounded-xl bg-rose-500/20 p-3 text-sm text-rose-100">{ERR[res.error]}</p>}

      <button type="submit" disabled={pending || !slot} className="rounded-2xl bg-gradient-to-r from-amber-300 to-yellow-400 px-4 py-4 text-lg font-extrabold text-slate-900 disabled:opacity-50">
        {pending ? "सेव हो रहा है…" : "✅ यह समय पक्का करें"}
      </button>
      <a href={waLink(draft)} className="text-center text-sm text-white/70 underline">
        या सीधे WhatsApp पर समय भेजें
      </a>
    </form>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { requireOwner } from "@/lib/owner";
import { supabaseAdmin } from "@/lib/supabase/server";
import { addDays, todayIST } from "@/lib/dates";
import { logout } from "@/app/login/actions";
import { BrandMark } from "@/components/BrandMark";
import { NewClinicForm, ClinicPauseButton, ClinicPlanForm, ProTrialForm, ResetPasswordForm, SignupReview } from "./OwnerForms";
import { signupRef, specialtyLabel } from "@/lib/signup";
import { PatientProForm } from "./PatientProForm";
import { LeadComposer } from "./LeadComposer";
import { FUNNEL_STEPS } from "@/lib/funnel";
import { serverEnv } from "@/lib/server-env";
import { planState, type ClinicPlanRow } from "@/lib/plans";
import { PLACES, SLOTS, dateLabelHi, timeLabel } from "@/lib/meet";
import { waLink } from "@/lib/whatsapp";
import { telegramReady } from "@/lib/telegram";

export const metadata: Metadata = { title: "Owner · Clinic Easy", robots: { index: false } };
export const dynamic = "force-dynamic";

type Row = {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  created_at: string;
  staff: { name: string; role: string; phone: string | null; email: string | null; active: boolean }[];
  patients: number;
  visits30: number;
  lastVisit: string | null;
  planLabel: string;
};

async function loadClinics(): Promise<Row[]> {
  const db = supabaseAdmin();
  const since = addDays(todayIST(), -30);
  const [{ data: clinics }, { data: staff }, { data: plans }] = await Promise.all([
    db.from("clinics").select("id, name, address, phone, created_at").order("created_at", { ascending: false }),
    db.from("users").select("clinic_id, name, role, phone, email, active"),
    // Separate query: before the Pro SQL is run these columns do not exist and this just returns nothing.
    db.from("clinics").select("id, plan, plan_until, pro_trial_ends_at, pro_trial_used"),
  ]);
  const planOf = (id: string) => {
    const row = (plans as (ClinicPlanRow & { id: string })[] | null)?.find((p) => p.id === id);
    if (!row) return "Basic";
    const s = planState(row);
    const name = s.tier === "pro_max" ? "Pro Max" : s.tier === "pro" ? "Pro" : "Basic";
    return s.pro ? `${name}${s.trial ? " (trial)" : ""} · ${s.daysLeft} दिन बाकी` : s.expired ? "Basic (Pro खत्म)" : name;
  };
  return Promise.all(
    (clinics ?? []).map(async (c) => {
      const [patients, visits, last] = await Promise.all([
        db.from("patients").select("id", { count: "exact", head: true }).eq("clinic_id", c.id),
        db.from("appointments").select("id", { count: "exact", head: true }).eq("clinic_id", c.id).gte("date", since),
        db.from("appointments").select("date").eq("clinic_id", c.id).order("date", { ascending: false }).limit(1),
      ]);
      return {
        ...c,
        staff: (staff ?? []).filter((s) => s.clinic_id === c.id),
        patients: patients.count ?? 0,
        visits30: visits.count ?? 0,
        lastVisit: last.data?.[0]?.date ?? null,
        planLabel: planOf(c.id),
      };
    }),
  );
}

type PendingSignup = {
  id: string;
  name: string;
  city: string | null;
  specialty: string | null;
  specialty_other: string | null;
  doctor_reg_no: string | null;
  phone: string | null;
  created_at: string;
};

/** Self sign-ups waiting for the team check. Before the sign-up SQL is run the columns do not exist: empty list. */
async function loadPendingSignups(): Promise<PendingSignup[]> {
  const { data, error } = await supabaseAdmin()
    .from("clinics")
    .select("id, name, city, specialty, specialty_other, doctor_reg_no, phone, created_at")
    .eq("signup_status", "pending")
    .order("created_at", { ascending: false });
  return error ? [] : ((data ?? []) as PendingSignup[]);
}

type ErrorRow = { id: number; created_at: string; source: string; path: string | null; message: string };

/** Errors of the last 24 hours from the app's own log (src/lib/error-log.ts). Table missing -> null. */
async function loadErrors(): Promise<{ total: number; rows: ErrorRow[] } | null> {
  const since = new Date(Date.now() - 86400_000).toISOString();
  const { data, count, error } = await supabaseAdmin()
    .from("app_errors")
    .select("id, created_at, source, path, message", { count: "exact" })
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(15);
  return error ? null : { total: count ?? 0, rows: (data ?? []) as ErrorRow[] };
}

const STEP_HI: Record<string, string> = {
  start: "/start खोला",
  numbers: "नंबर डाले",
  pains: "परेशानी चुनी",
  result: "नतीजा देखा",
  demo: "डेमो बटन",
  webinar: "वेबिनार",
  offer: "ऑफ़र देखा",
  whatsapp: "WhatsApp दबाया",
  signup: "रजिस्टर दबाया",
};

/** Doctor journey of the last 7 days: visitors per step + demo logins. Tables missing -> null. */
async function loadFunnel(): Promise<{ steps: { step: string; n: number }[]; demos: number } | null> {
  const db = supabaseAdmin();
  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  const [ev, demos] = await Promise.all([
    db.from("funnel_events").select("step").gte("at", since).limit(5000),
    db.from("demo_sessions").select("id", { count: "exact", head: true }).gte("started_at", since),
  ]);
  if (ev.error) return null;
  const count = new Map<string, number>();
  for (const r of ev.data ?? []) count.set(r.step, (count.get(r.step) ?? 0) + 1);
  return { steps: FUNNEL_STEPS.map((step) => ({ step, n: count.get(step) ?? 0 })), demos: demos.count ?? 0 };
}

type MeetingRow = { id: number; name: string; clinic: string | null; phone: string; meet_date: string; slot: string; meet_time: string | null; place: string; note: string | null; ref: string | null; created_at: string };

/** Doctors who picked a meeting time on /meet (from today on). Table missing -> null. */
async function loadMeetings(): Promise<MeetingRow[] | null> {
  const { data, error } = await supabaseAdmin()
    .from("meeting_requests")
    .select("id,name,clinic,phone,meet_date,slot,meet_time,place,note,ref,created_at")
    .gte("meet_date", todayIST())
    .neq("status", "cancelled")
    .order("meet_date")
    .order("meet_time", { nullsFirst: false })
    .limit(100);
  return error ? null : ((data ?? []) as MeetingRow[]);
}

const ROLE_HI: Record<string, string> = { doctor: "Doctor", admin: "Admin", attender: "Attender" };

export default async function OwnerPage() {
  const owner = await requireOwner();
  const [all, signups, errors, funnel, meetings] = await Promise.all([loadClinics(), loadPendingSignups(), loadErrors(), loadFunnel(), loadMeetings()]);
  const pendingIds = new Set(signups.map((p) => p.id));
  const clinics = all.filter((c) => !pendingIds.has(c.id));
  const active = clinics.filter((c) => c.staff.some((s) => s.active)).length;

  return (
    <div className="mx-auto min-h-screen max-w-3xl px-4 pb-16">
      <header className="sticky top-0 z-10 -mx-4 mb-5 bg-gradient-to-r from-[#050b1a] via-[#0b2545] to-teal-700 px-4 py-3 text-white shadow-lg sm:rounded-b-3xl">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <BrandMark size={40} />
            <div className="min-w-0">
              <div className="truncate text-lg font-bold leading-tight">Clinic Easy Owner</div>
              <div className="truncate text-sm text-teal-100/90">{owner.email}</div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Link href="/admin" className="btn-small bg-white/10 text-white ring-1 ring-white/30">
              ← App
            </Link>
            <form action={logout}>
              <button className="btn-small bg-white/10 text-white ring-1 ring-white/30">Logout</button>
            </form>
          </div>
        </div>
      </header>

      <div className="mb-5 grid grid-cols-2 gap-3">
        <div className="card text-center">
          <div className="text-3xl font-bold text-teal-800">{clinics.length}</div>
          <div className="text-sm text-slate-500">कुल clinics</div>
        </div>
        <div className="card text-center">
          <div className="text-3xl font-bold text-emerald-700">{active}</div>
          <div className="text-sm text-slate-500">चालू clinics</div>
        </div>
      </div>

      {errors && (
        <section className={`card mb-6 ${errors.total ? "ring-2 ring-rose-200" : ""}`} data-testid="owner-errors">
          <h2 className="text-xl font-bold">
            {errors.total ? `⚠️ पिछले 24 घंटे में ${errors.total} गड़बड़ी` : "✅ पिछले 24 घंटे में कोई गड़बड़ी नहीं"}
          </h2>
          {errors.total > 0 && (
            <>
              <p className="mt-1 text-sm text-slate-500">यह list Claude को भेजें, वह ठीक करेगा। मरीज़ का नाम/फ़ोन इसमें नहीं होता।</p>
              <ul className="mt-3 flex flex-col gap-2 text-sm">
                {errors.rows.map((e) => (
                  <li key={e.id} className="rounded-xl bg-rose-50 p-2">
                    <div className="text-xs text-slate-500">
                      {new Date(e.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} ·{" "}
                      {e.source === "browser" ? "फ़ोन/browser" : "server"} · {e.path ?? "—"}
                    </div>
                    <div className="break-words font-mono text-rose-800">{e.message}</div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {signups.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-3 text-xl font-bold">🩺 नए रजिस्ट्रेशन ({signups.length}): verify करके चालू करें</h2>
          <ul className="flex flex-col gap-3">
            {signups.map((p) => {
              const doc = all.find((c) => c.id === p.id)?.staff ?? [];
              const doctor = doc.find((s) => s.role === "doctor");
              const admin = doc.find((s) => s.role === "admin");
              return (
                <li key={p.id} className="card ring-2 ring-amber-200">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-lg font-bold">{p.name}</div>
                      <div className="text-sm text-slate-500">
                        Ref <b>{signupRef(p.id)}</b> · {p.created_at.slice(0, 16).replace("T", " ")} UTC
                      </div>
                    </div>
                  </div>
                  <ul className="mt-2 flex flex-col gap-1 text-sm">
                    <li><b>Doctor:</b> Dr. {doctor?.name ?? "—"} · {specialtyLabel(p.specialty) || "—"}{p.specialty_other ? ` (${p.specialty_other})` : ""}</li>
                    <li><b>शहर:</b> {p.city ?? "—"} · <b>Reg. no:</b> {p.doctor_reg_no ?? "—"}</li>
                    <li><b>मोबाइल:</b> {p.phone ?? doctor?.phone ?? "—"} · <b>Email:</b> {admin?.email ?? "—"}</li>
                  </ul>
                  <SignupReview clinicId={p.id} />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section id="meetings" className="card mb-6" data-testid="owner-meetings">
        <h2 className="mb-1 text-xl font-bold">🗓 Doctors से मीटिंग (/meet)</h2>
        <p className="mb-3 text-sm text-slate-500">
          निमंत्रण से doctor ने जो समय चुना। {telegramReady() ? "हर नई बुकिंग Telegram पर भी आती है।" : "Telegram अलर्ट अभी बंद है (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_IDS सेट करें)।"}
        </p>
        {meetings === null ? (
          <p className="text-sm text-amber-700">Meeting का database update अभी नहीं चला।</p>
        ) : meetings.length === 0 ? (
          <p className="text-sm text-slate-500">अभी कोई मीटिंग नहीं।</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {meetings.map((m) => (
              <li key={m.id} className="rounded-xl border border-slate-200 p-3 text-sm">
                <div className="font-bold">
                  {dateLabelHi(m.meet_date)} · {SLOTS.find((s) => s.id === m.slot)?.hi ?? m.slot}
                  {m.meet_time ? ` ${timeLabel(m.meet_time)}` : ""} · {m.name}
                  {m.clinic ? ` (${m.clinic})` : ""}
                </div>
                <div className="text-slate-600">
                  {PLACES.find((p) => p.id === m.place)?.hi ?? m.place} · +91 {m.phone}
                  {m.ref ? ` · ${m.ref}` : ""}
                  {m.note ? ` · ${m.note}` : ""}
                </div>
                <a className="mt-1 inline-block font-semibold text-emerald-700 underline" href={waLink(`नमस्ते ${m.name} जी 🙏 Clinic Easy से। आपका समय पक्का है: ${dateLabelHi(m.meet_date)} ${m.meet_time ? timeLabel(m.meet_time) : SLOTS.find((s) => s.id === m.slot)?.hi ?? ""}। मिलते हैं!`, m.phone)}>
                  WhatsApp पर पक्का करें
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card mb-6" data-testid="owner-funnel">
        <h2 className="mb-1 text-xl font-bold">🧭 Doctor journey (पिछले 7 दिन)</h2>
        <p className="mb-3 text-sm text-slate-500">
          कितने doctors किस क़दम तक पहुँचे। जहाँ संख्या अचानक गिरे, वही क़दम सुधारना है। लिंक: <b>/start</b> (चेकअप), <b>/webinar</b>, <b>/demo</b>.
        </p>
        {funnel ? (
          <div className="flex flex-col gap-1.5">
            {funnel.steps.map((s) => {
              const top = Math.max(1, funnel.steps[0].n);
              return (
                <div key={s.step} className="flex items-center gap-2 text-sm">
                  <span className="w-32 shrink-0 text-slate-600">{STEP_HI[s.step] ?? s.step}</span>
                  <span className="h-4 rounded bg-gradient-to-r from-teal-500 to-cyan-500" style={{ width: `${Math.max(2, (s.n / top) * 100)}%` }} />
                  <span className="font-bold">{s.n}</span>
                </div>
              );
            })}
            <div className="mt-2 text-sm text-slate-600">
              5 मिनट डेमो लॉगिन: <b>{funnel.demos}</b>
            </div>
          </div>
        ) : (
          <p className="text-sm text-amber-700">Journey का database update अभी नहीं चला।</p>
        )}
      </section>

      <section className="card mb-6" data-testid="owner-leads">
        <h2 className="mb-1 text-xl font-bold">💬 Doctor को अगला मैसेज (Auto-DM पैक)</h2>
        <p className="mb-3 text-sm text-slate-500">
          Stage चुनें, नाम और नंबर डालें। मैसेज तैयार, एक टैप में WhatsApp खुलेगा। भेजना आपके Send दबाने पर ही होगा।
        </p>
        <LeadComposer appUrl={serverEnv.appUrl()} />
      </section>

      <section className="card mb-6">
        <h1 className="mb-1 text-2xl font-bold">+ नई clinic जोड़ें</h1>
        <p className="mb-4 text-sm text-slate-500">
          Doctor मोबाइल नंबर से login करेगा। उसी doctor का email Admin login बनेगा (settings, staff, UPI के लिए)। Attender optional है।
        </p>
        <NewClinicForm />
      </section>

      <section className="card mb-6" data-testid="owner-reset">
        <h2 className="mb-1 text-xl font-bold">🔑 पासवर्ड रीसेट (टीम की मदद से)</h2>
        <p className="mb-4 text-sm text-slate-500">
          Doctor ईमेल OTP से खुद रीसेट नहीं कर पा रहा? पहले फ़ोन / WhatsApp पर पहचान जाँचें, फिर यहाँ नया अस्थायी पासवर्ड बनाकर उसी को भेजें।
        </p>
        <ResetPasswordForm />
      </section>

      <section className="card mb-6">
        <h2 className="mb-1 text-xl font-bold">✨ मरीज़ Health Pro चालू करें (₹499/महीना)</h2>
        <p className="mb-4 text-sm text-slate-500">
          मरीज़ ने UPI से पेमेंट किया? मोबाइल और महीने डालें, लिंक WhatsApp पर भेजें। लिंक खोलते ही उस फोन पर Pro चालू हो जाएगा।
        </p>
        <PatientProForm />
      </section>

      <h2 className="mb-3 text-xl font-bold">सभी clinics</h2>
      <ul className="flex flex-col gap-3">
        {clinics.map((c) => {
          const on = c.staff.some((s) => s.active);
          return (
            <li key={c.id} className={`card ${on ? "" : "opacity-60"}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-lg font-bold">
                    {c.name} {!on && <span className="ml-1 rounded-full bg-rose-100 px-2 py-0.5 text-xs text-rose-700">बंद</span>}
                  </div>
                  <div className="text-sm text-slate-500">
                    {[c.address, c.phone].filter(Boolean).join(" · ") || "—"} · जुड़ी: {c.created_at.slice(0, 10)}
                  </div>
                </div>
                <ClinicPauseButton clinicId={c.id} active={on} />
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
                <div className="rounded-xl bg-teal-50 p-2">
                  <div className="text-lg font-bold">{c.patients}</div>मरीज़
                </div>
                <div className="rounded-xl bg-teal-50 p-2">
                  <div className="text-lg font-bold">{c.visits30}</div>visits (30 दिन)
                </div>
                <div className="rounded-xl bg-teal-50 p-2">
                  <div className="text-lg font-bold">{c.lastVisit ?? "—"}</div>आख़िरी visit
                </div>
              </div>
              <ClinicPlanForm clinicId={c.id} label={c.planLabel} />
              <ProTrialForm clinicId={c.id} />
              <ul className="mt-3 flex flex-col gap-1 text-sm">
                {c.staff.map((s, i) => (
                  <li key={i} className={s.active ? "" : "line-through opacity-60"}>
                    <b>{ROLE_HI[s.role] ?? s.role}:</b> {s.name} · {s.phone ?? s.email}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

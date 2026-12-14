import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/staff";
import { StaffShell } from "@/components/StaffShell";
import { getT } from "@/lib/lang-server";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/lib/audit";
import { formatDate } from "@/lib/dates";
import { StatusBadge } from "@/components/StatusBadge";

export const dynamic = "force-dynamic";

type Appt = { id: string; date: string; token_number: number; status: string; complaint: string | null };
type Rx = { appointment_id: string; medicine: string; dose: string | null; timing: string | null; days: number };
type Course = { appointment_id: string | null; end_date: string; next_visit_date: string; days: number };
type Visit = { appointment_id: string; diagnosis: string | null; doctor_notes: string | null };

/** One patient's full record: details, every visit, problem, medicines, course end and next visit. */
export default async function PatientPage({ params }: { params: Promise<{ id: string }> }) {
  const staff = await requireRole(["attender", "doctor", "admin"]);
  const { t, lang } = await getT();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const supabase = await supabaseServer();

  const { data: p } = await supabase
    .from("patients")
    .select("id, name, phone, age, gender, address, created_at")
    .eq("id", id)
    .eq("clinic_id", staff.clinic_id)
    .maybeSingle();
  if (!p) notFound();

  const isDoctor = staff.role === "doctor";
  const [{ data: appts }, { data: rxs }, { data: courses }, { data: visits }] = await Promise.all([
    supabase
      .from("appointments")
      .select("id, date, token_number, status, complaint")
      .eq("clinic_id", staff.clinic_id)
      .eq("patient_id", id)
      .order("date", { ascending: false })
      .limit(100),
    supabase
      .from("prescription_items")
      .select("appointment_id, medicine, dose, timing, days")
      .eq("clinic_id", staff.clinic_id)
      .eq("patient_id", id)
      .order("position"),
    // Attender cannot read courses (database rule); the query then returns nothing.
    supabase
      .from("treatment_courses")
      .select("appointment_id, end_date, next_visit_date, days")
      .eq("clinic_id", staff.clinic_id)
      .eq("patient_id", id),
    isDoctor
      ? supabase
          .from("visits")
          .select("appointment_id, diagnosis, doctor_notes")
          .eq("clinic_id", staff.clinic_id)
          .eq("patient_id", id)
      : Promise.resolve({ data: [] as Visit[] }),
  ]);
  await audit(staff, "view", "patients", id, { via: "patient_register" });
  if (isDoctor) await audit(staff, "view", "visits", id, { via: "patient_register" });

  const list = (appts ?? []) as Appt[];
  const rxBy = new Map<string, Rx[]>();
  for (const r of (rxs ?? []) as Rx[]) rxBy.set(r.appointment_id, [...(rxBy.get(r.appointment_id) ?? []), r]);
  const courseBy = new Map<string, Course>();
  for (const c of (courses ?? []) as Course[]) if (c.appointment_id) courseBy.set(c.appointment_id, c);
  const visitBy = new Map<string, Visit>();
  for (const v of (visits ?? []) as Visit[]) visitBy.set(v.appointment_id, v);
  const doneCount = list.filter((a) => a.status === "done").length;

  return (
    <StaffShell staff={staff}>
      <Link href="/patients" className="mb-3 inline-block text-slate-500 underline">← {t("backToList")}</Link>

      <section className="card mb-4 flex flex-col gap-2" data-testid="patient-card">
        <div className="text-3xl font-bold">{p.name}</div>
        <div className="text-lg text-slate-600">
          {p.phone}
          {p.age != null ? ` · ${p.age} ${t("years")}` : ""}
          {p.gender ? ` · ${t(p.gender as "male")}` : ""}
        </div>
        {p.address && <div className="text-slate-500">📍 {p.address}</div>}
        <div className="text-sm text-slate-500">
          {t("patientSince")}: {formatDate(p.created_at.slice(0, 10), lang)} · {doneCount} {t("visitsWord")}
        </div>
        <div className="mt-2 flex gap-2">
          <Link href={`/desk?patient=${p.id}`} className="btn-primary min-h-14 flex-1 text-lg">🎟️ {t("giveToken")}</Link>
          <a href={`tel:+91${p.phone}`} className="btn-secondary min-h-14 px-5 text-lg">📞 {t("callWord")}</a>
        </div>
      </section>

      <h2 className="mb-2 text-xl font-bold">{t("visitHistory")}</h2>
      {!isDoctor && <p className="mb-2 text-sm text-slate-500">🔒 {t("doctorOnlyNote")}</p>}
      {list.length === 0 ? (
        <p className="card text-slate-500">{t("noVisitsYet")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {list.map((a) => {
            const rx = rxBy.get(a.id) ?? [];
            const c = courseBy.get(a.id);
            const v = visitBy.get(a.id);
            return (
              <li key={a.id} className="card flex flex-col gap-2 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {formatDate(a.date, lang, true)} · {t("tokenShort")} {a.token_number}
                  </span>
                  <StatusBadge status={a.status} t={t} />
                </div>
                {a.complaint && <div className="text-amber-900">🩺 {a.complaint}</div>}
                {v?.diagnosis && <div className="font-semibold text-teal-800">📋 {v.diagnosis}</div>}
                {v?.doctor_notes && <div className="whitespace-pre-wrap text-slate-700">{v.doctor_notes}</div>}
                {rx.length > 0 && (
                  <div className="rounded-xl bg-slate-50 p-2">
                    <div className="text-sm font-semibold text-slate-600">💊 {t("medicinesGiven")}</div>
                    <ul className="text-slate-800">
                      {rx.map((r, i) => (
                        <li key={i}>
                          {r.medicine}
                          {r.dose ? ` · ${r.dose}` : ""}
                          {r.timing && r.timing !== "any" ? ` · ${t(`timing_${r.timing}` as "timing_before_food")}` : ""}
                          {r.days ? ` · ${r.days} ${t("daysWord")}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {c && (
                  <div className="flex flex-wrap gap-x-4 text-sm text-slate-600">
                    <span>⏳ {t("medicineEnds")}: <b>{formatDate(c.end_date, lang)}</b></span>
                    <span>📅 {t("nextVisitShort")}: <b>{formatDate(c.next_visit_date, lang)}</b></span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </StaffShell>
  );
}

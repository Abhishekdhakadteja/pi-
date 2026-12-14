import Link from "next/link";
import { requireRole } from "@/lib/staff";
import { StaffShell } from "@/components/StaffShell";
import { getT } from "@/lib/lang-server";
import { supabaseServer } from "@/lib/supabase/server";
import { audit } from "@/lib/audit";
import { formatDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

const PER_PAGE = 30;

type Row = {
  id: string;
  name: string;
  phone: string;
  age: number | null;
  gender: string | null;
  address: string | null;
  created_at: string;
  appointments: { date: string; status: string; complaint: string | null }[];
};

/** Patient register: every patient who ever came to this clinic, newest first, with search. */
export default async function PatientsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const staff = await requireRole(["attender", "doctor", "admin"]);
  const { t, lang } = await getT();
  const sp = await searchParams;
  // Keep only letters, digits and spaces so the search can never break the query.
  const q = String(sp.q ?? "")
    .replace(/[^\p{L}\p{M}\p{N} ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  const page = Math.max(1, Math.min(1000, Number.parseInt(sp.page ?? "1", 10) || 1));
  const supabase = await supabaseServer();

  let query = supabase
    .from("patients")
    .select("id, name, phone, age, gender, address, created_at, appointments(date, status, complaint)", { count: "exact" })
    .eq("clinic_id", staff.clinic_id);
  if (q) {
    const digits = q.replace(/\D/g, "");
    query = digits.length >= 3 && digits.length === q.replace(/\s/g, "").length
      ? query.ilike("phone", `%${digits}%`)
      : query.ilike("name", `%${q}%`);
  }
  const { data, count } = await query
    .order("created_at", { ascending: false })
    .range((page - 1) * PER_PAGE, page * PER_PAGE - 1);
  const rows = (data ?? []) as unknown as Row[];
  const total = count ?? rows.length;
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));

  // The doctor also sees the last diagnosis (doctor notes stay doctor-only by database rule).
  const diagnosis = new Map<string, string>();
  if (staff.role === "doctor" && rows.length) {
    const { data: vs } = await supabase
      .from("visits")
      .select("patient_id, diagnosis, created_at")
      .eq("clinic_id", staff.clinic_id)
      .in("patient_id", rows.map((r) => r.id))
      .not("diagnosis", "is", null)
      .order("created_at", { ascending: false });
    for (const v of vs ?? []) if (v.diagnosis && !diagnosis.has(v.patient_id)) diagnosis.set(v.patient_id, v.diagnosis);
  }
  await audit(staff, "view_list", "patients", null, { search: !!q, page, count: rows.length });

  const link = (p: number) => `/patients?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`;

  return (
    <StaffShell staff={staff}>
      <div className="mb-1 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{t("patientsTitle")}</h1>
        <span className="rounded-full bg-teal-50 px-3 py-1 text-sm font-semibold text-teal-800 ring-1 ring-teal-200">
          {q ? t("patientsFound") : t("patientsTotal")}: {total}
        </span>
      </div>
      <p className="mb-4 text-slate-500">{t("patientsIntro")}</p>

      <Link href="/desk?new=1" data-testid="register-new-patient" className="btn-primary mb-4 min-h-16 w-full text-xl">
        ➕ {t("newPatientBig")}
      </Link>

      <form action="/patients" className="card mb-4 flex gap-2">
        <input
          name="q"
          defaultValue={q}
          className="input"
          placeholder={t("patientsSearch")}
          aria-label={t("patientsSearch")}
          maxLength={60}
          autoComplete="off"
        />
        <button className="btn-primary shrink-0 px-5">{t("searchBtn")}</button>
        {q && (
          <Link href="/patients" className="btn-small shrink-0 self-center text-slate-500 underline">
            {t("clearWord")}
          </Link>
        )}
      </form>

      {rows.length === 0 ? (
        <p className="card text-center text-lg text-slate-500">{q ? t("noMatch") : t("noPatientsYet")}</p>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="patient-register">
          {rows.map((p) => {
            const appts = [...p.appointments].sort((a, b) => b.date.localeCompare(a.date));
            const done = appts.filter((a) => a.status === "done");
            const last = done[0]?.date ?? null;
            const problem = appts.find((a) => a.complaint)?.complaint ?? null;
            const dx = diagnosis.get(p.id);
            return (
              <li key={p.id} className="card flex flex-col gap-2 p-4">
                <Link href={`/patients/${p.id}`} className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block truncate text-xl font-semibold">{p.name}</span>
                    <span className="block text-slate-600">
                      {p.phone}
                      {p.age != null ? ` · ${p.age} ${t("years")}` : ""}
                      {p.gender ? ` · ${t(p.gender as "male")}` : ""}
                    </span>
                    {p.address && <span className="block truncate text-sm text-slate-500">📍 {p.address}</span>}
                  </span>
                  <span className="shrink-0 text-right text-sm text-slate-500">
                    <span className="block text-lg font-bold text-teal-700">{done.length}</span>
                    {t("visitsWord")}
                    <span className="mt-1 block">{last ? formatDate(last, lang) : t("never")}</span>
                  </span>
                </Link>
                {(problem || dx) && (
                  <div className="rounded-xl bg-amber-50 p-2 text-sm text-amber-900 ring-1 ring-amber-200">
                    {problem && <div>🩺 {t("lastProblem")}: {problem}</div>}
                    {dx && <div>📋 {t("lastDiagnosis")}: {dx}</div>}
                  </div>
                )}
                <div className="flex gap-2">
                  <Link href={`/desk?patient=${p.id}`} className="btn-secondary min-h-11 flex-1 text-base">
                    🎟️ {t("giveToken")}
                  </Link>
                  <Link href={`/patients/${p.id}`} className="btn-small min-h-11 flex-1 bg-slate-100 text-slate-700">
                    📄 {t("visitHistory")}
                  </Link>
                  <a href={`tel:+91${p.phone}`} className="btn-small min-h-11 bg-slate-100 px-4 text-slate-700" aria-label={t("callWord")}>
                    📞
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {pages > 1 && (
        <nav className="mt-4 flex items-center justify-between gap-2">
          {page > 1 ? <Link href={link(page - 1)} className="btn-small bg-slate-100 text-slate-700">← {t("prevPage")}</Link> : <span />}
          <span className="text-slate-500">
            {t("pageWord")} {page} / {pages}
          </span>
          {page < pages ? <Link href={link(page + 1)} className="btn-small bg-slate-100 text-slate-700">{t("nextPage")} →</Link> : <span />}
        </nav>
      )}
    </StaffShell>
  );
}

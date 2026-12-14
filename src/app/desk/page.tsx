import { requireRole } from "@/lib/staff";
import { StaffShell } from "@/components/StaffShell";
import { getT } from "@/lib/lang-server";
import { AiBrief } from "@/components/os/AiBrief";
import { DeskClient } from "./DeskClient";
import { getPlanState } from "@/lib/subscription";
import { getProWords } from "@/lib/pro-content";
import { supabaseServer } from "@/lib/supabase/server";
import type { PatientSummary } from "@/lib/types";

export default async function DeskPage({
  searchParams,
}: {
  searchParams: Promise<{ denied?: string; patient?: string; new?: string }>;
}) {
  const staff = await requireRole(["attender", "admin", "doctor"]);
  const { t, lang } = await getT();
  const sp = await searchParams;
  const plan = await getPlanState(staff.clinic_id);

  // "Give token" from the patient register opens the desk on that patient.
  let initialPatient: PatientSummary | null = null;
  if (sp.patient && /^[0-9a-f-]{36}$/.test(sp.patient)) {
    const supabase = await supabaseServer();
    const { data } = await supabase
      .from("patients")
      .select("id, name, phone, age, gender, address")
      .eq("id", sp.patient)
      .eq("clinic_id", staff.clinic_id)
      .maybeSingle();
    if (data) initialPatient = { ...data, last_visit: null };
  }

  return (
    <StaffShell staff={staff} denied={!!sp.denied}>
      <h1 className="mb-4 text-2xl font-bold">{t(staff.role === "doctor" ? "deskNavDoctor" : "attenderDesk")}</h1>
      {staff.role !== "doctor" && <AiBrief staff={staff} lang={lang} compact />}
      <DeskClient
        key={initialPatient?.id ?? (sp.new ? "new" : "search")}
        voice={plan.pro}
        voiceLocked={plan.pro ? null : getProWords(lang).voiceDeskLocked}
        initialPatient={initialPatient}
        startNew={sp.new === "1"}
      />
    </StaffShell>
  );
}

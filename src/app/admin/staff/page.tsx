import { requireRole } from "@/lib/staff";
import { StaffShell } from "@/components/StaffShell";
import { getT } from "@/lib/lang-server";
import { supabaseServer } from "@/lib/supabase/server";
import { canToggle, inviteState, INVITE_WORDS } from "@/lib/staff-invite";
import { ActiveToggle, AddStaffForm, CancelInviteButton, InviteForm } from "./StaffForms";
import type { DictKey } from "@/lib/i18n";

export const dynamic = "force-dynamic";

type Row = { id: string; name: string; phone: string | null; email: string | null; role: string; active: boolean; moved_out_at?: string | null };
type Inv = { id: string; name: string; phone: string; role: string; expires_at: string; used_at: string | null; revoked_at: string | null };
type Log = { id: number; user_id: string | null; action: string; record_table: string; time: string };

export default async function StaffPage() {
  const staff = await requireRole(["admin", "doctor"]);
  const { t, lang } = await getT();
  const w = INVITE_WORDS[lang];
  const supabase = await supabaseServer();
  // Every query is limited by Row Level Security to this clinic; the .eq is a second lock.
  const [{ data }, { data: invites }, { data: logs }] = await Promise.all([
    supabase
      .from("users")
      .select("*") // "*" so this page also works before the 1 Dec SQL adds moved_out_at
      .eq("clinic_id", staff.clinic_id)
      .order("active", { ascending: false })
      .order("created_at"),
    supabase
      .from("staff_invites")
      .select("id, name, phone, role, expires_at, used_at, revoked_at")
      .eq("clinic_id", staff.clinic_id)
      .order("created_at", { ascending: false })
      .limit(30),
    supabase
      .from("audit_log")
      .select("id, user_id, action, record_table, time")
      .eq("clinic_id", staff.clinic_id)
      .order("time", { ascending: false })
      .limit(40),
  ]);
  const users = (data ?? []) as Row[];
  const names = new Map(users.map((u) => [u.id, u.name]));
  const open = ((invites ?? []) as Inv[]).filter((i) => inviteState(i) === "open");
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString(lang === "hi" ? "hi-IN" : "en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

  return (
    <StaffShell staff={staff}>
      <h1 className="mb-4 text-2xl font-bold">{t("staffNav")}</h1>
      <section className="card mb-4">
        <ul className="flex flex-col divide-y" data-testid="staff-list">
          {users.map((u) => (
            <li key={u.id} className={`flex items-center gap-3 py-3 ${u.active ? "" : "opacity-60"}`}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-lg font-semibold">{u.name}</span>
                <span className="block truncate text-sm text-slate-500">
                  {t(`role_${u.role}` as DictKey)}
                  {u.phone && ` · ${u.phone}`}
                  {u.email && !u.email.endsWith("@staff.clinicease.local") && ` · ${u.email}`}
                  {!u.active && ` · ${u.moved_out_at ? w.movedOutTag : t("inactive")}`}
                </span>
              </span>
              {canToggle(staff, u) && !u.moved_out_at && <ActiveToggle id={u.id} active={u.active} />}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-slate-500">{w.removedHelp}</p>
      </section>

      <section className="card mb-4" data-testid="invite-section">
        <h2 className="mb-1 text-xl font-bold">{w.inviteTitle}</h2>
        <p className="mb-3 text-sm text-slate-600">{w.inviteHelp}</p>
        <InviteForm canInviteDoctor={staff.role === "admin"} clinicName={staff.clinic.name} />
        <h3 className="mb-2 mt-5 font-bold">{w.openInvites}</h3>
        {open.length === 0 ? (
          <p className="text-sm text-slate-500">{w.noOpenInvites}</p>
        ) : (
          <ul className="flex flex-col divide-y" data-testid="open-invites">
            {open.map((i) => (
              <li key={i.id} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block truncate font-semibold">{i.name}</span>
                  <span className="block truncate text-slate-500">
                    {t(`role_${i.role}` as DictKey)} · {i.phone} · {w.expires} {fmt(i.expires_at)}
                  </span>
                </span>
                <CancelInviteButton id={i.id} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card mb-4" data-testid="staff-activity">
        <h2 className="mb-3 text-xl font-bold">{w.activity}</h2>
        {(logs ?? []).length === 0 ? (
          <p className="text-sm text-slate-500">{w.noActivity}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {((logs ?? []) as Log[]).map((l) => (
              <li key={l.id} className="flex gap-2">
                <span className="w-28 shrink-0 text-slate-500">{fmt(l.time)}</span>
                <span className="min-w-0 flex-1 truncate">
                  <b>{(l.user_id && names.get(l.user_id)) || "—"}</b> · {l.action} · {l.record_table}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {staff.role === "admin" && (
        <section className="card">
          <h2 className="mb-3 text-xl font-bold">{w.directAdd}</h2>
          <AddStaffForm />
        </section>
      )}
    </StaffShell>
  );
}

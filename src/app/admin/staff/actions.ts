"use server";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import { assertRole } from "@/lib/staff";
import { audit } from "@/lib/audit";
import { cleanName, normalizePhone } from "@/lib/validate";
import { serverEnv } from "@/lib/server-env";
import { canInvite, inviteLink, staffLoginEmail, type InviteRole } from "@/lib/staff-invite";
import type { ErrorCode } from "@/lib/i18n";

type Res = { ok: true } | { ok: false; error: ErrorCode };
const ROLES = ["attender", "doctor", "admin"] as const;

/** Admin adds a staff login with a password they set. (The invite link below is the safer way.) */
export async function addStaff(form: FormData): Promise<Res> {
  const admin = await assertRole(["admin"]);
  const name = cleanName(form.get("name"));
  if (!name) return { ok: false, error: "err_name" };
  const role = ROLES.find((r) => r === form.get("role"));
  if (!role) return { ok: false, error: "err_generic" };
  const phoneRaw = String(form.get("phone") ?? "").trim();
  const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
  if (phoneRaw && !phone) return { ok: false, error: "err_phone" };
  const emailRaw = String(form.get("email") ?? "").trim().toLowerCase();
  if (emailRaw && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) return { ok: false, error: "err_generic" };
  if (!emailRaw && !phone) return { ok: false, error: "err_phone" };
  const password = String(form.get("password") ?? "");
  if (password.length < 8 || password.length > 72) return { ok: false, error: "err_password" };
  // Mobile-only staff get a private placeholder email (they log in with the mobile number).
  const email = emailRaw || staffLoginEmail(phone!, randomBytes(6).toString("hex"));

  const db = supabaseAdmin();
  if (phone) {
    const { data: taken } = await db.from("users").select("id").eq("phone", phone).maybeSingle();
    if (taken) return { ok: false, error: "err_exists" };
  }
  const { data: created, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !created.user) return { ok: false, error: error?.message?.toLowerCase().includes("already") ? "err_exists" : "err_generic" };
  // clinic_id comes from the admin's own session, never from the form.
  const { error: e2 } = await db.from("users").insert({ id: created.user.id, clinic_id: admin.clinic_id, name, phone, email, role, active: true });
  if (e2) {
    await db.auth.admin.deleteUser(created.user.id);
    return { ok: false, error: "err_generic" };
  }
  await audit(admin, "add_staff", "users", created.user.id, { role });
  revalidatePath("/admin/staff");
  return { ok: true };
}

/**
 * Switch a staff login off (or back on). The database decides who may do it (set_staff_active):
 * same clinic only, doctor → attenders only, never yourself, never the last doctor/admin.
 * Switching off ends every open session (database) and blocks the login itself, so their phone is
 * logged out at once and the mobile number is free for another clinic's invite.
 */
export async function setStaffActive(id: string, active: boolean): Promise<{ ok: true } | { ok: false; error: ErrorCode | "lastOne" | "phoneTaken" | "movedOut" }> {
  const me = await assertRole(["admin", "doctor"]);
  if (id === me.id) return { ok: false, error: "cannotRemoveSelf" };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("set_staff_active", { p_user: id, p_active: active });
  if (error) {
    if (error.code === "P0002") return { ok: false, error: "lastOne" };
    if (error.code === "23505") return { ok: false, error: "phoneTaken" };
    if (error.code === "P0003") return { ok: false, error: "movedOut" };
    if (error.code === "P0001") return { ok: false, error: "cannotRemoveSelf" };
    return { ok: false, error: "err_not_allowed" };
  }
  // The database already confirmed this user is in my clinic. Now block / unblock the login.
  try {
    await supabaseAdmin().auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
  } catch (e) {
    console.error("staff ban toggle failed", e);
  }
  revalidatePath("/admin/staff");
  return { ok: true };
}

export type InviteRes =
  | { ok: true; code: string; link: string; expiresAt: string }
  | { ok: false; error: "err_name" | "err_phone" | "err_not_allowed" | "phoneTaken" | "alreadyHere" | "tooMany" | "err_generic" };

/** Doctor/admin makes a one-time invite link for one person's mobile number. */
export async function createInvite(form: FormData): Promise<InviteRes> {
  const me = await assertRole(["admin", "doctor"]);
  const name = cleanName(form.get("name"));
  if (!name) return { ok: false, error: "err_name" };
  const phone = normalizePhone(String(form.get("phone") ?? ""));
  if (!phone) return { ok: false, error: "err_phone" };
  const role: InviteRole = form.get("role") === "doctor" ? "doctor" : "attender";
  if (!canInvite(me.role, role)) return { ok: false, error: "err_not_allowed" };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc("create_staff_invite", { p_role: role, p_name: name, p_phone: phone });
  if (error || !data) {
    if (error?.code === "23505") return { ok: false, error: "phoneTaken" };
    if (error?.code === "P0004") return { ok: false, error: "alreadyHere" };
    if (error?.code === "54000") return { ok: false, error: "tooMany" };
    if (error?.code === "42501") return { ok: false, error: "err_not_allowed" };
    return { ok: false, error: "err_generic" };
  }
  const d = data as { id: string; code: string; expires_at: string };
  await audit(me, "invite_created", "staff_invites", d.id, { role });
  revalidatePath("/admin/staff");
  return { ok: true, code: d.code, link: inviteLink(serverEnv.appUrl(), d.code), expiresAt: d.expires_at };
}

export async function cancelInvite(id: string): Promise<{ ok: boolean }> {
  await assertRole(["admin", "doctor"]);
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("revoke_staff_invite", { p_id: id });
  revalidatePath("/admin/staff");
  return { ok: !error };
}


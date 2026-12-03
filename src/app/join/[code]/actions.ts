"use server";
import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/validate";
import { ROLE_HOME, type Role } from "@/lib/staff";
import { normalizeInviteCode, staffLoginEmail, type InviteStatus } from "@/lib/staff-invite";

export type JoinState = { error?: InviteStatus | "err_phone" | "err_password" | "error" };

/**
 * A new staff member accepts an invite. The clinic is NEVER taken from this form: the database
 * reads it from the invite (complete_staff_invite). Steps:
 *  1. claim_staff_invite: atomically marks the code used, only if the mobile number matches.
 *  2. create the login (Supabase Auth), or, when they come back to the clinic that removed them,
 *     switch their own old login back on with the new password.
 *  3. complete_staff_invite: creates (or brings back) the staff row in the invite's clinic. An old,
 *     switched-off row in ANOTHER clinic gives up the number for good.
 * If 2 or 3 fails, everything is undone and the code can be tried again.
 */
export async function acceptInvite(_prev: JoinState, form: FormData): Promise<JoinState> {
  const code = normalizeInviteCode(form.get("code"));
  if (!code) return { error: "invalid" };
  const phone = normalizePhone(String(form.get("phone") ?? ""));
  if (!phone) return { error: "err_phone" };
  const password = String(form.get("password") ?? "");
  if (password.length < 8 || password.length > 72) return { error: "err_password" };

  const db = supabaseAdmin();
  const { data: claim, error: e1 } = await db.rpc("claim_staff_invite", { p_code: code, p_phone: phone });
  if (e1 || !claim) return { error: "error" };
  const c = claim as { status: InviteStatus; invite_id?: string; role?: Role };
  if (c.status !== "ok" || !c.invite_id) return { error: c.status };

  // Coming back to the clinic that removed them? Then their own old login is switched back on
  // (same id, same history). Otherwise a fresh login is made for the new clinic.
  const { data: inv } = await db.from("staff_invites").select("clinic_id").eq("id", c.invite_id).maybeSingle();
  const { data: back } = inv
    ? await db
        .from("users")
        .select("id, email")
        .eq("clinic_id", inv.clinic_id)
        .eq("phone", phone)
        .eq("active", false)
        .is("moved_out_at", null)
        .maybeSingle()
    : { data: null };

  let email: string;
  let userId: string;
  if (back?.email) {
    email = back.email;
    userId = back.id;
    const { error: e2 } = await db.auth.admin.updateUserById(userId, { password, ban_duration: "none" });
    if (e2) {
      await db.rpc("release_staff_invite", { p_invite: c.invite_id });
      return { error: "error" };
    }
  } else {
    email = staffLoginEmail(phone, randomBytes(6).toString("hex"));
    const { data: created, error: e2 } = await db.auth.admin.createUser({ email, password, email_confirm: true });
    if (e2 || !created.user) {
      await db.rpc("release_staff_invite", { p_invite: c.invite_id });
      return { error: "error" };
    }
    userId = created.user.id;
  }
  const { data: done, error: e3 } = await db.rpc("complete_staff_invite", {
    p_invite: c.invite_id,
    p_user: userId,
    p_email: email,
  });
  if (e3 || !done) {
    if (back?.email) await db.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
    else await db.auth.admin.deleteUser(userId);
    await db.rpc("release_staff_invite", { p_invite: c.invite_id });
    return { error: e3?.code === "23505" ? "phone_taken" : "error" };
  }

  // Log them in on this phone and open their own screen.
  const supabase = await supabaseServer();
  const { error: e4 } = await supabase.auth.signInWithPassword({ email, password });
  if (e4) redirect(`/login?id=${phone}`);
  redirect(ROLE_HOME[(done as { role: Role }).role]);
}

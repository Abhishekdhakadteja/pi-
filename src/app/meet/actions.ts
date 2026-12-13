"use server";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { supabaseAdmin } from "@/lib/supabase/server";
import { serverEnv } from "@/lib/server-env";
import { cleanRef } from "@/lib/demo";
import { nowTimeIST, todayIST } from "@/lib/dates";
import { meetSummary, validateMeet, type MeetInput } from "@/lib/meet";
import { notifyFounders } from "@/lib/telegram";

export type MeetResult =
  | { ok: true; summary: string; notified: boolean }
  | { ok: false; error: "name" | "phone" | "date" | "slot" | "time" | "busy" | "server" };

/** Saves a doctor's meeting request and pings the founders on Telegram. */
export async function requestMeeting(input: Partial<MeetInput> & { ref?: string | null }): Promise<MeetResult> {
  const today = todayIST();
  const v = validateMeet(input, today, nowTimeIST());
  if (!v.ok) return v;
  try {
    const h = await headers();
    const ip = h.get("x-nf-client-connection-ip") || h.get("x-forwarded-for")?.split(",")[0]?.trim() || "?";
    const visitor = createHash("sha256").update(`meet:${ip}:${serverEnv.patientSessionSecret()}`).digest("hex").slice(0, 32);
    const db = supabaseAdmin();
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { count } = await db
      .from("meeting_requests")
      .select("id", { count: "exact", head: true })
      .eq("visitor", visitor)
      .gte("created_at", since);
    if ((count ?? 0) >= 5) return { ok: false, error: "busy" };
    const ref = cleanRef(input.ref);
    const { data, error } = await db
      .from("meeting_requests")
      .insert({ ...v.value, ref, visitor })
      .select("id")
      .single();
    if (error || !data) return { ok: false, error: "server" };
    const summary = meetSummary(v.value, today);
    const sent = await notifyFounders(`${summary}${ref ? `\n🔖 ${ref}` : ""}\n\nसूची: ${serverEnv.appUrl()}/owner#meetings`);
    if (sent) await db.from("meeting_requests").update({ notified: true }).eq("id", data.id);
    return { ok: true, summary, notified: sent > 0 };
  } catch {
    return { ok: false, error: "server" };
  }
}

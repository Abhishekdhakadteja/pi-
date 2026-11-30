import Link from "next/link";
import { getLang } from "@/lib/lang-server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { normalizeInviteCode, formatInviteCode, INVITE_WORDS, type InviteStatus } from "@/lib/staff-invite";
import { BrandMark, BrandName } from "@/components/BrandMark";
import { LangSwitch } from "@/components/LangSwitch";
import { JoinForm } from "./JoinForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Join clinic · Clinic Easy", robots: { index: false, follow: false } };

type Peek = { status: InviteStatus; clinic_name?: string; role?: "attender" | "doctor"; name?: string; phone_hint?: string };

export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const lang = await getLang();
  const w = INVITE_WORDS[lang];
  const code = normalizeInviteCode(decodeURIComponent((await params).code));
  let peek: Peek = { status: "invalid" };
  if (code) {
    const { data } = await supabaseAdmin().rpc("peek_staff_invite", { p_code: code });
    if (data) peek = data as Peek;
  }
  const roleWord = peek.role === "doctor" ? (lang === "hi" ? "डॉक्टर" : "Doctor") : lang === "hi" ? "अटेंडर" : "Attender";
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-xl font-bold">
          <BrandMark size={32} />
          <BrandName />
        </span>
        <LangSwitch />
      </header>
      <h1 className="text-3xl font-bold">{w.joinTitle}</h1>
      {peek.status === "ok" && code ? (
        <>
          <section className="card flex flex-col gap-1" data-testid="join-clinic">
            <span className="text-sm text-slate-500">{w.joinFor}</span>
            <span className="text-2xl font-bold">{peek.clinic_name}</span>
            <span className="text-lg">
              {peek.name} · {w.asRole}: <b>{roleWord}</b>
            </span>
            <span className="text-sm text-slate-500">
              {w.forMobile}: {peek.phone_hint} · Code {formatInviteCode(code)}
            </span>
          </section>
          <JoinForm code={code} />
        </>
      ) : (
        <section className="card flex flex-col gap-3">
          <p className="error-box" role="alert" data-testid="join-error">
            {w[`st_${peek.status}` as keyof typeof w] ?? w.st_invalid}
          </p>
          <Link href="/login" className="btn-secondary">{w.goLogin}</Link>
        </section>
      )}
    </main>
  );
}

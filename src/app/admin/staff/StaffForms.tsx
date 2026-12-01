"use client";
import { useRef, useState, useTransition } from "react";
import { useT } from "@/components/LangProvider";
import { PasswordInput } from "@/components/PasswordInput";
import { addStaff, cancelInvite, createInvite, setStaffActive, type InviteRes } from "./actions";
import { formatInviteCode, inviteMessage, INVITE_WORDS } from "@/lib/staff-invite";
import { waLink } from "@/lib/share";
import type { ErrorCode } from "@/lib/i18n";

export function AddStaffForm() {
  const { t } = useT();
  const ref = useRef<HTMLFormElement>(null);
  const [msg, setMsg] = useState<"saved" | ErrorCode | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      ref={ref}
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        start(async () => {
          const r = await addStaff(f);
          setMsg(r.ok ? "saved" : r.error);
          if (r.ok) ref.current?.reset();
        });
      }}
    >
      <input name="name" className="input" placeholder={t("name")} required maxLength={120} />
      <select name="role" className="input" aria-label={t("role")} defaultValue="attender">
        <option value="attender">{t("role_attender")}</option>
        <option value="doctor">{t("role_doctor")}</option>
        <option value="admin">{t("role_admin")}</option>
      </select>
      <input name="phone" className="input" inputMode="numeric" placeholder={t("phone")} maxLength={16} />
      <input name="email" className="input" type="email" placeholder={`${t("emailWord")} (optional)`} maxLength={120} autoCapitalize="none" />
      <PasswordInput name="password" className="input" placeholder={t("password")} required minLength={8} maxLength={72} autoComplete="new-password" />
      {msg && <p className={msg === "saved" ? "ok-box" : "error-box"}>{t(msg)}</p>}
      <button className="btn-primary" disabled={pending}>{pending ? t("loading") : t("addStaff")}</button>
    </form>
  );
}

/** Doctor/admin: make a one-time invite link for one person's mobile number, then send it on WhatsApp. */
export function InviteForm({ canInviteDoctor, clinicName }: { canInviteDoctor: boolean; clinicName: string }) {
  const { t, lang } = useT();
  const w = INVITE_WORDS[lang];
  const ref = useRef<HTMLFormElement>(null);
  const [res, setRes] = useState<(InviteRes & { name: string; phone: string; role: "attender" | "doctor" }) | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const errText = (e: string) =>
    e === "phoneTaken" ? w.phoneTaken : e === "alreadyHere" ? w.alreadyHere : e === "tooMany" ? w.tooMany : t(e as ErrorCode);
  return (
    <div className="flex flex-col gap-3">
      <form
        ref={ref}
        className="flex flex-col gap-3"
        data-testid="invite-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const name = String(f.get("name") ?? "").trim();
          const phone = String(f.get("phone") ?? "").replace(/\D/g, "").slice(-10);
          const role = f.get("role") === "doctor" ? "doctor" : "attender";
          setCopied(false);
          start(async () => {
            const r = await createInvite(f);
            setRes({ ...r, name, phone, role });
            if (r.ok) ref.current?.reset();
          });
        }}
      >
        <input name="name" className="input" placeholder={t("name")} required maxLength={120} />
        <input name="phone" className="input" inputMode="numeric" placeholder={t("phone")} required maxLength={16} />
        {canInviteDoctor ? (
          <select name="role" className="input" aria-label={t("role")} defaultValue="attender">
            <option value="attender">{t("role_attender")}</option>
            <option value="doctor">{t("role_doctor")}</option>
          </select>
        ) : (
          <input type="hidden" name="role" value="attender" />
        )}
        <button className="btn-primary" disabled={pending}>{pending ? t("loading") : w.makeInvite}</button>
      </form>
      {res && !res.ok && <p className="error-box" role="alert">{errText(res.error)}</p>}
      {res && res.ok && (
        <div className="ok-box flex flex-col gap-2" data-testid="invite-result">
          <span className="text-3xl font-bold tracking-widest" data-testid="invite-code">{formatInviteCode(res.code)}</span>
          <span className="break-all text-sm">{res.link}</span>
          <div className="grid grid-cols-2 gap-2">
            <a
              className="btn-small bg-green-600 text-center text-white"
              target="_blank"
              rel="noopener noreferrer"
              href={waLink(res.phone, inviteMessage({ lang, clinic: clinicName, name: res.name, role: res.role, link: res.link, code: res.code }))}
            >
              {w.sendWa}
            </a>
            <button
              type="button"
              className="btn-small border-2 border-teal-600 bg-white text-teal-800"
              onClick={() => {
                navigator.clipboard?.writeText(res.link).then(() => setCopied(true), () => setCopied(false));
              }}
            >
              {copied ? w.copied : w.copy}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function CancelInviteButton({ id }: { id: string }) {
  const { lang } = useT();
  const [pending, start] = useTransition();
  return (
    <button
      className="btn-small border-2 border-red-300 bg-white text-red-700"
      disabled={pending}
      onClick={() => start(async () => void (await cancelInvite(id)))}
    >
      {INVITE_WORDS[lang].cancelInvite}
    </button>
  );
}

export function ActiveToggle({ id, active }: { id: string; active: boolean }) {
  const { t, lang } = useT();
  const w = INVITE_WORDS[lang];
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="flex flex-col items-end">
      <button
        className={`btn-small ${active ? "border-2 border-red-300 bg-white text-red-700" : "bg-teal-700 text-white"}`}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await setStaffActive(id, !active);
            setErr(r.ok ? null : r.error === "lastOne" ? w.lastOne : r.error === "phoneTaken" ? w.phoneTaken : r.error === "movedOut" ? w.movedOut : t(r.error));
          })
        }
      >
        {active ? t("removeStaff") : t("restoreStaff")}
      </button>
      {err && <span className="text-sm text-red-700">{err}</span>}
    </span>
  );
}

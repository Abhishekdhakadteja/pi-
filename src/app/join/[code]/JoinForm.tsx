"use client";
import { useActionState } from "react";
import { useT } from "@/components/LangProvider";
import { PasswordInput } from "@/components/PasswordInput";
import { INVITE_WORDS } from "@/lib/staff-invite";
import { acceptInvite, type JoinState } from "./actions";

export function JoinForm({ code }: { code: string }) {
  const { t, lang } = useT();
  const w = INVITE_WORDS[lang];
  const [state, action, pending] = useActionState<JoinState, FormData>(acceptInvite, {});
  const err = state.error;
  const errText = !err
    ? null
    : err === "err_phone" || err === "err_password"
      ? t(err)
      : (w[`st_${err}` as keyof typeof w] ?? w.st_error);
  return (
    <form action={action} className="card flex flex-col gap-4" data-testid="join-form">
      <input type="hidden" name="code" value={code} />
      <div>
        <label className="label" htmlFor="phone">{w.yourMobile}</label>
        <input id="phone" name="phone" className="input" inputMode="numeric" autoComplete="tel" required maxLength={16} />
      </div>
      <div>
        <label className="label" htmlFor="password">{w.makePassword}</label>
        <PasswordInput id="password" name="password" className="input" autoComplete="new-password" required minLength={8} maxLength={72} />
      </div>
      {errText && <p className="error-box" role="alert">{errText}</p>}
      <button className="btn-primary" disabled={pending}>{pending ? t("loading") : w.join}</button>
    </form>
  );
}

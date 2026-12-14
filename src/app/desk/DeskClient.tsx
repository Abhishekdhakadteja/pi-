"use client";
import { useState, useTransition } from "react";
import { useT } from "@/components/LangProvider";
import { addPatient, bookPatient, searchPatients, updatePatient } from "./actions";
import { ComplaintInput } from "@/components/ComplaintInput";
import { VoiceButton, appendSpoken } from "@/components/os/VoiceButton";
import { addDays, formatDate, formatTime, todayIST } from "@/lib/dates";
import { normalizePhone } from "@/lib/validate";
import type { BookResult, PatientSummary } from "@/lib/types";
import type { ErrorCode } from "@/lib/i18n";

type View = "search" | "add" | "patient" | "result";

/** voice: mic buttons on the desk forms (Pro, like doctor voice notes); voiceLocked: the one-line Pro hint for Basic. */
export function DeskClient({
  voice = false,
  voiceLocked = null,
  initialPatient = null,
  startNew = false,
}: {
  voice?: boolean;
  voiceLocked?: string | null;
  /** Opened from the patient register ("Give token"): go straight to this patient. */
  initialPatient?: PatientSummary | null;
  /** Opened with ?new=1: go straight to the new patient form. */
  startNew?: boolean;
}) {
  const { t, lang } = useT();
  const [view, setView] = useState<View>(initialPatient ? "patient" : startNew ? "add" : "search");
  const [phone, setPhone] = useState("");
  const [patients, setPatients] = useState<PatientSummary[] | null>(null);
  const [chosen, setChosen] = useState<PatientSummary | null>(initialPatient);
  const [booking, setBooking] = useState<BookResult | null>(null);
  const [otherDay, setOtherDay] = useState(false);
  const [day, setDay] = useState(addDays(todayIST(), 1));
  const [error, setError] = useState<ErrorCode | null>(null);
  const [complaint, setComplaint] = useState("");
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();

  function run<T>(fn: () => Promise<T>, then: (v: T) => void) {
    setError(null);
    start(async () => {
      try {
        then(await fn());
      } catch {
        setError(navigator.onLine ? "err_generic" : ("err_network" as ErrorCode));
      }
    });
  }

  function reset() {
    setView("search");
    setPhone("");
    setPatients(null);
    setChosen(null);
    setBooking(null);
    setOtherDay(false);
    setError(null);
    setComplaint("");
    setEditing(false);
  }

  function doSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!normalizePhone(phone)) return setError("err_phone");
    run(
      () => searchPatients(phone),
      (r) => {
        if (!r.ok) return setError(r.error);
        setPhone(r.phone);
        setPatients(r.patients);
        setView(r.patients.length ? "search" : "add");
      },
    );
  }

  function doBook(date?: string) {
    if (!chosen) return;
    run(
      () => bookPatient(chosen.id, date, complaint),
      (r) => {
        if (!r.ok) return setError(r.error);
        setBooking(r.booking);
        setView("result");
      },
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <p className="error-box" role="alert">{t(error)}</p>}

      {view === "search" && (
        <>
          <button
            type="button"
            data-testid="new-patient"
            className="btn-primary min-h-20 flex-col gap-0.5 text-2xl"
            onClick={() => {
              setPatients(null);
              setView("add");
            }}
          >
            <span>➕ {t("newPatientBig")}</span>
            <span className="text-sm font-medium opacity-80">{t("newPatientSub")}</span>
          </button>
          <form onSubmit={doSearch} className="card flex flex-col gap-3">
            <label className="label" htmlFor="phone">{t("orSearchOld")}</label>
            <input
              id="phone"
              className="input text-3xl tracking-wider"
              inputMode="numeric"
              autoComplete="off"
              placeholder="98765 43210"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={16}
              autoFocus
            />
            <button className="btn-primary" disabled={pending}>{pending ? t("loading") : t("search")}</button>
          </form>

          {patients && patients.length > 0 && (
            <div className="card flex flex-col gap-3">
              <h2 className="text-xl font-bold">{t("choosePatient")}</h2>
              {patients.map((p) => (
                <button
                  key={p.id}
                  className="flex w-full items-center justify-between rounded-xl border-2 border-slate-200 p-4 text-left active:bg-teal-50"
                  onClick={() => {
                    setChosen(p);
                    setView("patient");
                  }}
                >
                  <span>
                    <span className="block text-xl font-semibold">{p.name}</span>
                    <span className="text-slate-600">
                      {p.age != null ? `${p.age} ${t("years")}` : ""} {p.gender ? `· ${t(p.gender as "male")}` : ""}
                      {p.address ? ` · ${p.address}` : ""}
                    </span>
                  </span>
                  <span className="text-right text-sm text-slate-500">
                    {t("lastVisit")}
                    <br />
                    {p.last_visit ? formatDate(p.last_visit, lang) : t("never")}
                  </span>
                </button>
              ))}
              <button className="btn-secondary" onClick={() => setView("add")}>+ {t("addNewFamilyMember")}</button>
            </div>
          )}
        </>
      )}

      {view === "add" && (
        <AddPatientForm
          voice={voice}
          voiceLocked={voiceLocked}
          phone={phone}
          pending={pending}
          showNotFound={patients !== null && patients.length === 0}
          onCancel={reset}
          onSubmit={(input) =>
            run(
              () => addPatient(input),
              (r) => {
                if (!r.ok) return setError(r.error);
                setChosen(r.patient);
                setView("patient");
              },
            )
          }
        />
      )}

      {view === "patient" && chosen && editing && (
        <PatientFields
          title={t("editDetails")}
          initial={chosen}
          pending={pending}
          submitLabel={t("save")}
          onCancel={() => setEditing(false)}
          onSubmit={(input) =>
            run(
              () => updatePatient(chosen.id, input),
              (r) => {
                if (!r.ok) return setError(r.error);
                setChosen({ ...r.patient, last_visit: chosen.last_visit });
                setPatients((ps) => ps?.map((p) => (p.id === chosen.id ? { ...r.patient, last_visit: p.last_visit } : p)) ?? ps);
                setEditing(false);
              },
            )
          }
        />
      )}

      {view === "patient" && chosen && !editing && (
        <div className="card flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-2xl font-bold">{chosen.name}</div>
              <div className="text-lg text-slate-600">
                {chosen.phone}
                {chosen.age != null ? ` · ${chosen.age} ${t("years")}` : ""}
                {chosen.gender ? ` · ${t(chosen.gender as "male")}` : ""}
              </div>
              {chosen.address && <div className="text-slate-500">📍 {chosen.address}</div>}
            </div>
            <button type="button" className="btn-small shrink-0 bg-slate-100 text-slate-700" onClick={() => setEditing(true)}>
              ✎ {t("editWord")}
            </button>
          </div>
          <ComplaintInput value={complaint} onChange={setComplaint} />
          {voice && (
            <div className="-mt-2 flex items-center gap-2 text-sm text-slate-500">
              <VoiceButton compact target="complaint" onSpoken={(s) => setComplaint((c) => appendSpoken(c, s).slice(0, 300))} />
              <span>{t("voiceComplaint")}</span>
            </div>
          )}
          <button className="btn-primary min-h-20 text-2xl" disabled={pending} onClick={() => doBook()}>
            {pending ? t("loading") : t("bookToday")}
          </button>
          {!otherDay ? (
            <button className="btn-secondary" onClick={() => setOtherDay(true)}>{t("bookAnotherDay")}</button>
          ) : (
            <div className="flex flex-col gap-3 rounded-xl bg-slate-50 p-4">
              <label className="label" htmlFor="day">{t("pickDate")}</label>
              <input
                id="day"
                type="date"
                className="input"
                min={todayIST()}
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
              <button className="btn-primary" disabled={pending} onClick={() => doBook(day)}>{t("book")}</button>
            </div>
          )}
          <button className="btn-small text-slate-600 underline" onClick={reset}>{t("newSearch")}</button>
        </div>
      )}

      {view === "result" && booking && chosen && (
        <BookingResult
          booking={booking}
          name={chosen.name}
          pending={pending}
          onBookDay={(d) => doBook(d)}
          onDone={reset}
        />
      )}
    </div>
  );
}

function AddPatientForm({
  voice,
  voiceLocked,
  phone,
  pending,
  showNotFound,
  onSubmit,
  onCancel,
}: {
  voice: boolean;
  voiceLocked: string | null;
  phone: string;
  pending: boolean;
  showNotFound: boolean;
  onSubmit: (v: { name: string; phone: string; age: string; gender: string; address: string; consent: boolean }) => void;
  onCancel: () => void;
}) {
  const { t } = useT();
  const [consent, setConsent] = useState(false);
  const [localErr, setLocalErr] = useState<ErrorCode | null>(null);
  return (
    <form
      className="card flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (!consent) return setLocalErr("consentRequired");
        setLocalErr(null);
        onSubmit({
          name: String(f.get("name") ?? ""),
          phone: String(f.get("phone") ?? ""),
          age: String(f.get("age") ?? ""),
          gender: String(f.get("gender") ?? ""),
          address: String(f.get("address") ?? ""),
          consent,
        });
      }}
    >
      {showNotFound && <p className="text-lg text-slate-700">{t("noPatientFound")}</p>}
      {voice ? (
        <p className="-mb-1 rounded-xl bg-rose-50 p-2 text-sm text-rose-800">🎤 {t("voiceDeskHint")}</p>
      ) : voiceLocked ? (
        <a href="/pro" className="-mb-1 text-sm text-amber-700 underline">🔒 {voiceLocked}</a>
      ) : null}
      <div>
        <label className="label" htmlFor="name">{t("name")}</label>
        <div className="flex gap-2">
          <input id="name" name="name" className="input" required maxLength={120} autoFocus />
          {voice && <VoiceButton compact target="name" />}
        </div>
      </div>
      <div>
        <label className="label" htmlFor="newphone">{t("phone")}</label>
        <div className="flex gap-2">
          <input id="newphone" name="phone" className="input" inputMode="numeric" defaultValue={phone} required maxLength={16} />
          {voice && <VoiceButton compact target="newphone" kind="digits" />}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="age">{t("age")}</label>
          <div className="flex gap-2">
            <input id="age" name="age" className="input" inputMode="numeric" maxLength={3} />
            {voice && <VoiceButton compact target="age" kind="digits" />}
          </div>
        </div>
        <div>
          <label className="label" htmlFor="gender">{t("gender")}</label>
          <select id="gender" name="gender" className="input" defaultValue="">
            <option value="">-</option>
            <option value="male">{t("male")}</option>
            <option value="female">{t("female")}</option>
            <option value="other">{t("other")}</option>
          </select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="address">{t("address")}</label>
        <div className="flex gap-2">
          <input id="address" name="address" className="input" maxLength={300} />
          {voice && <VoiceButton compact target="address" />}
        </div>
      </div>
      <label className="flex items-start gap-3 rounded-xl bg-amber-50 p-4 ring-1 ring-amber-200">
        <input
          type="checkbox"
          name="consent"
          className="mt-1 h-7 w-7 shrink-0 accent-teal-700"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
        />
        <span className="text-lg">{t("consentText")}</span>
      </label>
      {localErr && <p className="error-box" role="alert">{t(localErr)}</p>}
      <button className="btn-primary" disabled={pending}>{pending ? t("loading") : t("addPatient")}</button>
      <button type="button" className="btn-small text-slate-600 underline" onClick={onCancel}>{t("cancel")}</button>
    </form>
  );
}

function PatientFields({
  title,
  initial,
  pending,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  title: string;
  initial: PatientSummary;
  pending: boolean;
  submitLabel: string;
  onSubmit: (v: { name: string; age: string; gender: string; address: string }) => void;
  onCancel: () => void;
}) {
  const { t } = useT();
  return (
    <form
      className="card flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        onSubmit({
          name: String(f.get("name") ?? ""),
          age: String(f.get("age") ?? ""),
          gender: String(f.get("gender") ?? ""),
          address: String(f.get("address") ?? ""),
        });
      }}
    >
      <h2 className="text-xl font-bold">{title}</h2>
      <div className="text-slate-500">{initial.phone}</div>
      <div>
        <label className="label" htmlFor="ename">{t("name")}</label>
        <input id="ename" name="name" className="input" required maxLength={120} defaultValue={initial.name} autoFocus />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="eage">{t("age")}</label>
          <input id="eage" name="age" className="input" inputMode="numeric" maxLength={3} defaultValue={initial.age ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="egender">{t("gender")}</label>
          <select id="egender" name="gender" className="input" defaultValue={initial.gender ?? ""}>
            <option value="">-</option>
            <option value="male">{t("male")}</option>
            <option value="female">{t("female")}</option>
            <option value="other">{t("other")}</option>
          </select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="eaddress">{t("address")}</label>
        <input id="eaddress" name="address" className="input" maxLength={300} defaultValue={initial.address ?? ""} />
      </div>
      <button className="btn-primary" disabled={pending}>{pending ? t("loading") : submitLabel}</button>
      <button type="button" className="btn-small text-slate-600 underline" onClick={onCancel}>{t("cancel")}</button>
    </form>
  );
}

function BookingResult({
  booking,
  name,
  pending,
  onBookDay,
  onDone,
}: {
  booking: BookResult;
  name: string;
  pending: boolean;
  onBookDay: (d: string) => void;
  onDone: () => void;
}) {
  const { t, lang } = useT();
  if (booking.result === "full") {
    return (
      <div className="card flex flex-col gap-4 text-center">
        <p className="text-3xl font-bold text-red-700">{t("dayFull")}</p>
        {booking.next_free_day && (
          <>
            <p className="text-xl">
              {t("nextFreeDay")}: <b>{formatDate(booking.next_free_day, lang, true)}</b>
            </p>
            <button className="btn-primary" disabled={pending} onClick={() => onBookDay(booking.next_free_day!)}>
              {t("bookOn")} {formatDate(booking.next_free_day, lang, true)}
            </button>
          </>
        )}
        <button className="btn-secondary" onClick={onDone}>{t("newSearch")}</button>
      </div>
    );
  }
  if (booking.result !== "booked" && booking.result !== "existing") {
    return (
      <div className="card flex flex-col gap-4">
        <p className="error-box">{t(booking.result === "past" ? "err_past" : "err_slot_taken")}</p>
        <button className="btn-secondary" onClick={onDone}>{t("newSearch")}</button>
      </div>
    );
  }
  const a = booking.appointment;
  return (
    <div className="card flex flex-col items-center gap-2 text-center">
      {booking.result === "existing" && <p className="ok-box w-full">{t("alreadyBooked")}</p>}
      <div className="text-xl font-semibold">{name}</div>
      <div className="text-lg text-slate-600">{t("tokenNumber")}</div>
      <div className="text-[7rem] font-black leading-none text-teal-700" data-testid="token">{a.token_number}</div>
      <div className="text-2xl">
        {formatDate(a.date, lang, true)} · {formatTime(a.slot_time)}
      </div>
      <button className="btn-primary mt-4" onClick={onDone}>{t("newSearch")}</button>
    </div>
  );
}

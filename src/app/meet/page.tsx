import type { Metadata } from "next";
import Link from "next/link";
import { BrandMark, BrandName } from "@/components/BrandMark";
import { LegalLinks } from "@/components/LegalLinks";
import { cleanRef } from "@/lib/demo";
import { meetDates, dateLabelHi } from "@/lib/meet";
import { todayIST } from "@/lib/dates";
import { MeetForm } from "./MeetForm";

export const metadata: Metadata = {
  title: "मिलने का समय चुनें · Clinic Easy AI",
  description: "Doctors: pick a day and time, and the Clinic Easy team comes to your clinic (or calls) to set up your AI clinic.",
};

export const dynamic = "force-dynamic";

export default async function MeetPage({ searchParams }: { searchParams: Promise<{ n?: string; c?: string; r?: string }> }) {
  const sp = await searchParams;
  const today = todayIST();
  const dates = meetDates(today).map((d) => ({ d, label: dateLabelHi(d, today) }));
  const name = String(sp.n ?? "").slice(0, 80);
  const clinic = String(sp.c ?? "").slice(0, 100);
  return (
    <main className="os min-h-screen overflow-hidden">
      <div className="mx-auto max-w-xl px-4 pb-16">
        <header className="flex items-center justify-between py-5">
          <Link href="/" className="flex items-center gap-2.5 text-lg text-white">
            <BrandMark size={38} />
            <BrandName />
          </Link>
        </header>
        <section className="mb-5 text-white">
          <p className="text-xs font-semibold tracking-widest text-amber-300">॥ निजी आमंत्रण ॥ · FOUNDING DOCTOR PASS</p>
          <h1 className="mt-2 text-3xl font-extrabold leading-tight">
            {name ? `${name} जी, ` : ""}मिलने का समय आप चुनिए
          </h1>
          <p className="mt-2 text-white/75">
            दिन और समय चुनें। हमारे पास तुरंत सूचना आएगी और Clinic Easy की टीम उसी समय आपसे मिलेगी, आपकी clinic पर या फ़ोन पर। 15 मिनट, बिना किसी बंधन के।
          </p>
        </section>
        <MeetForm dates={dates} today={today} name={name} clinic={clinic} refTag={cleanRef(sp.r)} />
        <section className="mt-6 grid gap-3 sm:grid-cols-2">
          <Link href="/webinar" className="rounded-2xl border border-white/15 bg-white/5 p-4 text-white hover:bg-white/10">
            <div className="text-lg font-bold">🎬 7 मिनट का डेमो</div>
            <div className="text-sm text-white/70">अपने आप चलता है, आवाज़ के साथ</div>
          </Link>
          <Link href="/demo" className="rounded-2xl border border-white/15 bg-white/5 p-4 text-white hover:bg-white/10">
            <div className="text-lg font-bold">▶ ख़ुद चलाकर देखें</div>
            <div className="text-sm text-white/70">असली ऐप, नकली मरीज़, 5 मिनट</div>
          </Link>
        </section>
        <LegalLinks className="mt-10 justify-center" />
      </div>
    </main>
  );
}

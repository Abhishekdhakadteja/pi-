import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  INVITE_ALPHABET,
  INVITE_WORDS,
  canInvite,
  canToggle,
  formatInviteCode,
  inviteLink,
  inviteMessage,
  inviteState,
  normalizeInviteCode,
  staffLoginEmail,
} from "@/lib/staff-invite";
import { isPlaceholderEmail } from "@/lib/password-reset";

describe("invite codes", () => {
  it("accepts the code however it is typed or pasted", () => {
    expect(normalizeInviteCode("abcd-efgh")).toBe("ABCDEFGH");
    expect(normalizeInviteCode(" ABCD EFGH ")).toBe("ABCDEFGH");
    expect(normalizeInviteCode("ABCDEFGH")).toBe("ABCDEFGH");
  });
  it("rejects wrong length, confusing letters and junk", () => {
    expect(normalizeInviteCode("ABCDEFG")).toBeNull();
    expect(normalizeInviteCode("ABCDEFGHJ")).toBeNull();
    expect(normalizeInviteCode("ABCDEFG0")).toBeNull(); // 0 is never used
    expect(normalizeInviteCode("ABCDEFGI")).toBeNull(); // I is never used
    expect(normalizeInviteCode(null)).toBeNull();
    expect(normalizeInviteCode("../../etc")).toBeNull();
  });
  it("alphabet has no look-alike characters", () => {
    for (const ch of "01OIL") expect(INVITE_ALPHABET.includes(ch)).toBe(false);
  });
  it("formats and links", () => {
    expect(formatInviteCode("ABCDEFGH")).toBe("ABCD-EFGH");
    expect(inviteLink("https://x.app/", "ABCDEFGH")).toBe("https://x.app/join/ABCD-EFGH");
    expect(normalizeInviteCode("ABCD-EFGH")).toBe("ABCDEFGH");
  });
});

describe("who may invite or switch off whom", () => {
  it("attender can never invite", () => {
    expect(canInvite("attender", "attender")).toBe(false);
    expect(canInvite("attender", "doctor")).toBe(false);
  });
  it("doctor invites attenders only; admin invites attenders and doctors", () => {
    expect(canInvite("doctor", "attender")).toBe(true);
    expect(canInvite("doctor", "doctor")).toBe(false);
    expect(canInvite("admin", "doctor")).toBe(true);
  });
  it("nobody switches themselves off; doctor only switches attenders", () => {
    expect(canToggle({ id: "a", role: "admin" }, { id: "a", role: "admin" })).toBe(false);
    expect(canToggle({ id: "d", role: "doctor" }, { id: "x", role: "attender" })).toBe(true);
    expect(canToggle({ id: "d", role: "doctor" }, { id: "x", role: "admin" })).toBe(false);
    expect(canToggle({ id: "t", role: "attender" }, { id: "x", role: "attender" })).toBe(false);
  });
});

describe("invite state and messages", () => {
  const now = Date.parse("2026-11-30T12:00:00Z");
  it("open only while unused, not cancelled and not expired", () => {
    expect(inviteState({ used_at: null, revoked_at: null, expires_at: "2026-12-01T12:00:00Z" }, now)).toBe("open");
    expect(inviteState({ used_at: "x", revoked_at: null, expires_at: "2026-12-01T12:00:00Z" }, now)).toBe("used");
    expect(inviteState({ used_at: null, revoked_at: "x", expires_at: "2026-12-01T12:00:00Z" }, now)).toBe("revoked");
    expect(inviteState({ used_at: null, revoked_at: null, expires_at: "2026-11-30T11:59:00Z" }, now)).toBe("expired");
  });
  it("WhatsApp text carries clinic, link and code in both languages", () => {
    for (const lang of ["hi", "en"] as const) {
      const m = inviteMessage({ lang, clinic: "Sharma Clinic", name: "Ravi", role: "attender", link: "https://x/join/ABCD-EFGH", code: "ABCDEFGH" });
      expect(m).toContain("Sharma Clinic");
      expect(m).toContain("https://x/join/ABCD-EFGH");
      expect(m).toContain("ABCD-EFGH");
    }
  });
  it("Hindi and English word lists have the same keys", () => {
    expect(Object.keys(INVITE_WORDS.hi).sort()).toEqual(Object.keys(INVITE_WORDS.en).sort());
  });
  it("staff login email is private, unique per join, and recognised as a placeholder", () => {
    const a = staffLoginEmail("9876543210", "a1b2c3d4e5f6");
    const b = staffLoginEmail("9876543210", "ffeeddccbbaa");
    expect(a).not.toBe(b);
    expect(isPlaceholderEmail(a)).toBe(true);
  });
});

describe("database lock (migration text)", () => {
  const sql = readFileSync(path.join(__dirname, "../supabase/migrations/20261130000001_staff_invites_and_clinic_lock.sql"), "utf8");
  it("invite functions that skip the login check are server-only", () => {
    for (const fn of ["peek_staff_invite", "claim_staff_invite", "complete_staff_invite", "release_staff_invite"]) {
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated`));
    }
  });
  it("the clinic of a new staff row comes from the invite, not from the app", () => {
    expect(sql).toMatch(/values \(p_user, v\.clinic_id, v\.name, v\.phone, p_email, v\.role, true\)/);
  });
  it("the browser can no longer insert or remove staff rows", () => {
    expect(sql).toMatch(/drop policy if exists users_admin_write/);
    expect(sql).toMatch(/revoke insert, delete, truncate on public\.users from authenticated, anon/);
  });
  it("every linking table has the same-clinic guard", () => {
    for (const t of ["appointments", "visits", "treatment_courses", "reminders", "payments", "prescription_items", "staff_devices", "staff_presence_events"]) {
      expect(sql).toMatch(new RegExp(`create trigger same_clinic before insert or update on public\\.${t}`));
    }
  });
});

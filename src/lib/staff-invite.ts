// Staff invites: how an attender (or a second doctor) joins exactly ONE clinic.
//
// The doctor/admin makes an invite for a name + mobile number. The database makes a random
// 8-letter code, keeps only its hash, and ties it to that clinic and that mobile number.
// The new staff member opens the link, types the same mobile number and a password. They never
// choose a clinic or a doctor: the clinic comes from the invite. One use, 48 hours, then dead.
//
// Pure functions only (unit tested). Server code is in src/app/join and src/app/admin/staff.

export const INVITE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const INVITE_LENGTH = 8;
export const INVITE_HOURS = 48;

/** "abcd-efgh " → "ABCDEFGH". null when it cannot be one of our codes. */
export function normalizeInviteCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (c.length !== INVITE_LENGTH) return null;
  for (const ch of c) if (!INVITE_ALPHABET.includes(ch)) return null;
  return c;
}

/** "ABCDEFGH" → "ABCD-EFGH" (easier to read out on a call). */
export function formatInviteCode(code: string): string {
  return code.length === INVITE_LENGTH ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function inviteLink(appUrl: string, code: string): string {
  return `${appUrl.replace(/\/$/, "")}/join/${formatInviteCode(code)}`;
}

/**
 * Private login email for a mobile-only staff member. A random part keeps it unique, so a person
 * who once worked at another clinic (switched off there) can still join a new one.
 */
export function staffLoginEmail(phone: string, rand: string): string {
  return `${phone}.${rand.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8)}@staff.clinicease.local`;
}

export type InviteStatus = "ok" | "invalid" | "used" | "revoked" | "expired" | "wrong_phone" | "phone_taken";
export type InviteRole = "attender" | "doctor";

/** What the clinic owner sends on WhatsApp. No patient data, nothing secret except the code itself. */
export function inviteMessage(o: {
  lang: "hi" | "en";
  clinic: string;
  name: string;
  role: InviteRole;
  link: string;
  code: string;
}): string {
  const code = formatInviteCode(o.code);
  if (o.lang === "en") {
    return [
      `Hello ${o.name}, ${o.clinic} has added you as ${o.role === "doctor" ? "a doctor" : "an attender"} on Clinic Easy.`,
      `Open this link, enter your own mobile number and make your password:`,
      o.link,
      `Code: ${code} (works once, for ${INVITE_HOURS} hours). Do not share it.`,
    ].join("\n");
  }
  return [
    `नमस्ते ${o.name}, ${o.clinic} ने आपको Clinic Easy पर ${o.role === "doctor" ? "डॉक्टर" : "अटेंडर"} के रूप में जोड़ा है।`,
    `यह link खोलें, अपना मोबाइल नंबर डालें और अपना password बनाएँ:`,
    o.link,
    `Code: ${code} (एक बार, ${INVITE_HOURS} घंटे तक चलेगा)। किसी को न बताएँ।`,
  ].join("\n");
}

/** Open = can still be used. */
export function inviteState(i: { used_at: string | null; revoked_at: string | null; expires_at: string }, now = Date.now()):
  | "open"
  | "used"
  | "revoked"
  | "expired" {
  if (i.used_at) return "used";
  if (i.revoked_at) return "revoked";
  if (new Date(i.expires_at).getTime() <= now) return "expired";
  return "open";
}

/** Who may invite whom. The database checks the same rule again (create_staff_invite). */
export function canInvite(me: "attender" | "doctor" | "admin", role: InviteRole): boolean {
  if (me === "admin") return role === "attender" || role === "doctor";
  if (me === "doctor") return role === "attender";
  return false;
}

/** Who may switch whom off. The database checks the same rule again (set_staff_active). */
export function canToggle(me: { id: string; role: "attender" | "doctor" | "admin" }, target: { id: string; role: string }): boolean {
  if (me.id === target.id) return false;
  if (me.role === "admin") return true;
  if (me.role === "doctor") return target.role === "attender";
  return false;
}

export const INVITE_WORDS = {
  hi: {
    inviteTitle: "नया स्टाफ बुलाएँ (Invite link)",
    inviteHelp: "नाम और मोबाइल डालें। Link सिर्फ़ उसी मोबाइल नंबर से, सिर्फ़ एक बार, 48 घंटे तक चलेगा। वह व्यक्ति किसी और clinic में नहीं जुड़ सकता।",
    makeInvite: "Invite link बनाएँ",
    sendWa: "WhatsApp पर भेजें",
    copy: "Copy करें",
    copied: "Copy हो गया",
    openInvites: "खुले invite",
    noOpenInvites: "कोई खुला invite नहीं।",
    cancelInvite: "रद्द करें",
    expires: "ख़त्म",
    activity: "स्टाफ ने क्या किया (आख़िरी 40)",
    noActivity: "अभी कुछ नहीं।",
    directAdd: "या ख़ुद password बनाकर जोड़ें (Admin)",
    phoneTaken: "यह मोबाइल नंबर अभी किसी दूसरी clinic में चालू है। वहाँ का डॉक्टर हटा दे, फिर यह invite काम करेगा।",
    alreadyHere: "यह मोबाइल नंबर पहले से आपकी clinic में चालू है।",
    movedOut: "यह व्यक्ति अब दूसरी clinic में जुड़ चुका है। वापस लाने के लिए नया invite भेजें (जब वह वहाँ से हटे)।",
    movedOutTag: "दूसरी clinic में चले गए",
    removedHelp: "हटाते ही उसका login हर फ़ोन से बंद हो जाता है और नंबर आज़ाद हो जाता है: वह किसी दूसरी clinic का invite ले सकता है।",
    tooMany: "बहुत सारे खुले invite हैं। पुराने रद्द करें।",
    lastOne: "आख़िरी डॉक्टर/एडमिन को नहीं हटा सकते।",
    joinTitle: "Clinic से जुड़ें",
    joinFor: "आपको इस clinic ने बुलाया है:",
    asRole: "पद",
    forMobile: "मोबाइल",
    yourMobile: "आपका मोबाइल नंबर",
    makePassword: "अपना password बनाएँ (कम से कम 8 अक्षर)",
    join: "जुड़ें और login करें",
    st_invalid: "यह link सही नहीं है। Clinic से नया link माँगें।",
    st_used: "यह link पहले ही इस्तेमाल हो चुका है। Login करें, या clinic से नया link माँगें।",
    st_revoked: "यह link रद्द कर दिया गया है। Clinic से नया link माँगें।",
    st_expired: "यह link पुराना हो गया (48 घंटे)। Clinic से नया link माँगें।",
    st_wrong_phone: "यह मोबाइल नंबर इस invite से मेल नहीं खाता। जिस नंबर पर invite बना है वही डालें।",
    st_phone_taken: "यह मोबाइल नंबर अभी किसी दूसरी clinic में चालू है। पुरानी clinic के डॉक्टर से कहें कि आपको हटा दें, फिर यही link दोबारा खोलें।",
    st_error: "कुछ गड़बड़ हुई। दोबारा कोशिश करें।",
    goLogin: "Login पर जाएँ",
  },
  en: {
    inviteTitle: "Invite new staff (link)",
    inviteHelp: "Enter name and mobile. The link works only with that mobile number, only once, for 48 hours. That person cannot join any other clinic with it.",
    makeInvite: "Make invite link",
    sendWa: "Send on WhatsApp",
    copy: "Copy",
    copied: "Copied",
    openInvites: "Open invites",
    noOpenInvites: "No open invites.",
    cancelInvite: "Cancel",
    expires: "ends",
    activity: "Staff activity (last 40)",
    noActivity: "Nothing yet.",
    directAdd: "Or add with a password you set (Admin)",
    phoneTaken: "This mobile is active in another clinic right now. Once that doctor removes it, this invite will work.",
    alreadyHere: "This mobile is already active in your clinic.",
    movedOut: "This person has joined another clinic. To bring them back, send a new invite (after they leave there).",
    movedOutTag: "moved to another clinic",
    removedHelp: "Removing someone logs them out on every phone at once and frees their number: they can accept another clinic's invite.",
    tooMany: "Too many open invites. Cancel old ones.",
    lastOne: "You cannot remove the last doctor/admin.",
    joinTitle: "Join your clinic",
    joinFor: "You were invited by:",
    asRole: "Role",
    forMobile: "Mobile",
    yourMobile: "Your mobile number",
    makePassword: "Make your password (at least 8 characters)",
    join: "Join and log in",
    st_invalid: "This link is not valid. Ask the clinic for a new link.",
    st_used: "This link was already used. Log in, or ask the clinic for a new link.",
    st_revoked: "This link was cancelled. Ask the clinic for a new link.",
    st_expired: "This link is too old (48 hours). Ask the clinic for a new link.",
    st_wrong_phone: "This mobile number does not match the invite. Use the number the invite was made for.",
    st_phone_taken: "This mobile is still active in another clinic. Ask that doctor to remove you, then open this link again.",
    st_error: "Something went wrong. Please try again.",
    goLogin: "Go to login",
  },
} as const;

export type InviteWord = keyof (typeof INVITE_WORDS)["hi"];

import "server-only";

// Free instant alerts to the founders through a Telegram bot (Bot API, no cost, no limit that matters here).
// Netlify env: TELEGRAM_BOT_TOKEN (secret, from @BotFather) and TELEGRAM_CHAT_IDS (comma-separated chat ids
// of Abhishek and Aniket; each must press Start on the bot once). Missing settings = silently off.

export function telegramReady(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && chatIds().length);
}

function chatIds(): string[] {
  return (process.env.TELEGRAM_CHAT_IDS || process.env.TELEGRAM_CHAT_ID || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^-?\d{3,20}$/.test(s));
}

/** Sends a plain-text message to every founder chat. Returns how many were delivered. Never throws. */
export async function notifyFounders(text: string): Promise<number> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return 0;
  let sent = 0;
  for (const chat_id of chatIds()) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id, text: text.slice(0, 4000), disable_web_page_preview: true }),
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) sent++;
    } catch {
      // an alert must never break the booking
    }
  }
  return sent;
}

export const MAX_EMAIL = 254;
export const TOPICS = ["general", "research", "careers", "press", "early-access"] as const;

// Pragmatic check: one @, no spaces, a dot in the domain, sane lengths. Real verification = double opt-in later.
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (!email || email.length > MAX_EMAIL || !EMAIL_RE.test(email)) return null;
  return email;
}

export function cleanText(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  // strip control characters except newlines/tabs
  return raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
}

export type Validation<T> = { ok: true; value: T } | { ok: false; field: string; message: string };

export function validateWaitlist(body: Record<string, unknown>): Validation<{ email: string; source: string }> {
  const email = normalizeEmail(body.email);
  if (!email) return { ok: false, field: "email", message: "Please enter a valid email address." };
  const source = cleanText(body.source, 40).replace(/[^a-z0-9_-]/gi, "") || "web";
  return { ok: true, value: { email, source } };
}

export function validateContact(
  body: Record<string, unknown>,
): Validation<{ name: string; email: string; topic: string; message: string }> {
  const email = normalizeEmail(body.email);
  if (!email) return { ok: false, field: "email", message: "Please enter a valid email address." };
  const message = cleanText(body.message, 5000);
  if (message.length < 10) return { ok: false, field: "message", message: "Please write a message of at least 10 characters." };
  const topicRaw = cleanText(body.topic, 40);
  const topic = (TOPICS as readonly string[]).includes(topicRaw) ? topicRaw : "general";
  return { ok: true, value: { name: cleanText(body.name, 120), email, topic, message } };
}

/** True when the hidden honeypot field was filled in (bots fill every field). */
export function isBot(body: Record<string, unknown>): boolean {
  return typeof body.company === "string" && body.company.trim() !== "";
}

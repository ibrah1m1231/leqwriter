// Transactional email (only password resets today). Two free-tier HTTP providers, no extra dependencies:
//   RESEND_API_KEY → Resend (needs a domain you own, verified in Resend)
//   BREVO_API_KEY  → Brevo  (can send from a single verified address, no domain needed)
// Without either: in development the email is printed to the server log so you can click the link;
// in production (NODE_ENV=production, or on Render) email is "off" and the app tells users to contact support instead.
import { config } from './config.js';

export const outbox = []; // last few messages in console mode, read by the tests

export function emailInfo() {
  if (config.email.resendKey) return { mode: 'resend', enabled: true };
  if (config.email.brevoKey) return { mode: 'brevo', enabled: true };
  if (!config.isProduction) return { mode: 'console', enabled: true };
  return { mode: 'off', enabled: false };
}

function parseFrom(from) {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  return m ? { name: m[1].replace(/^"|"$/g, ''), email: m[2] } : { name: '', email: from.trim() };
}

/** Sends one email. Throws on provider errors; callers decide whether that is fatal. */
export async function sendEmail({ to, subject, text, html }) {
  const { mode } = emailInfo();
  const from = config.email.from;
  if (mode === 'resend') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.email.resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return;
  }
  if (mode === 'brevo') {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': config.email.brevoKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender: parseFrom(from), to: [{ email: to }], subject, textContent: text, htmlContent: html }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Brevo ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return;
  }
  if (mode === 'console') {
    outbox.push({ to, subject, text, at: new Date() });
    if (outbox.length > 50) outbox.shift();
    if (process.env.EMAIL_LOG !== 'off') console.log(`[email:dev] to=${to} · ${subject}\n${text}\n`);
    return;
  }
  throw new Error('Email is not configured');
}

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function passwordResetEmail({ name, link, minutes }) {
  const first = String(name || '').split(' ')[0] || 'there';
  const text = `Hi ${first},

Someone (hopefully you) asked to reset the password for your FRQ Studio account.
Open this link to choose a new password. It works once and expires in ${minutes} minutes:

${link}

If you didn't ask for this, you can ignore this email. Your password won't change.

FRQ Studio`;
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.5;color:#111;max-width:480px">
<p>Hi ${escHtml(first)},</p>
<p>Someone (hopefully you) asked to reset the password for your FRQ Studio account. This link works once and expires in ${minutes} minutes.</p>
<p><a href="${escHtml(link)}" style="display:inline-block;background:#0e7490;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600">Choose a new password</a></p>
<p style="font-size:13px;color:#555">Or paste this into your browser:<br>${escHtml(link)}</p>
<p style="font-size:13px;color:#555">If you didn't ask for this, ignore this email. Your password won't change.</p>
<p>FRQ Studio</p></div>`;
  return { subject: 'Reset your FRQ Studio password', text, html };
}

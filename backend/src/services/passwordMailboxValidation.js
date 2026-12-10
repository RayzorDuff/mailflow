import { validateHost } from './hostValidation.js';
import { getConnectionPolicy } from './connectionPolicy.js';

export const ALLOWED_IMAP_PORTS = new Set([143, 993]);
export const ALLOWED_SMTP_PORTS = new Set([465, 587]);

export function validatePort(port, allowed) {
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    return `Port ${port} is not a valid port number`;
  }
  // When private/local hosts are explicitly allowed (e.g. Proton Mail Bridge on 1143/1025),
  // skip the whitelist — the operator has already opted into unrestricted host access.
  if (process.env.ALLOW_PRIVATE_IMAP_HOSTS === 'true') return null;
  if (!allowed.has(n)) {
    return `Port ${port} is not allowed. Allowed: ${[...allowed].join(', ')}`;
  }
  return null;
}

// Reject strings that contain characters that could inject extra email headers.
export function hasHeaderInjectionChars(str) {
  return typeof str === 'string' && /[\r\n\0]/.test(str);
}

const GRAPHEMES = new Intl.Segmenter('en', { granularity: 'grapheme' });
// The whole of it must be one emoji sequence: a flag (two regional indicators), a keycap, a tag
// flag (Scotland), or an emoji with an optional skin tone, joined (ZWJ) to more of the same. Only
// a grapheme count let in an emoji under a pile of combining marks, a letter keycap, invisible tag
// characters and plain text symbols such as ©.
const EMOJI = /^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}|(?!\p{Regional_Indicator})(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)$/u;
export function normalizeAccountIcon(icon) {
  if (icon === null || icon === undefined) return { value: null };
  if (typeof icon !== 'string') return { error: 'icon must be a string' };
  const value = icon.trim();
  if (!value) return { value: null };
  if (value.length > 32 || [...GRAPHEMES.segment(value)].length !== 1 || !EMOJI.test(value)) {
    return { error: 'icon must be a single emoji' };
  }
  return { value };
}

// Reuse the same validation for self-service and future approved provisioning.
export async function validatePasswordMailbox({ name, email_address, icon, signature_enabled, sender_name, imap_host, imap_port, smtp_host, smtp_port }) {
  if (!name || !email_address) return { error: 'Name and email required' };
  const { value: iconValue, error: iconError } = normalizeAccountIcon(icon);
  if (iconError) return { error: iconError };
  if (typeof signature_enabled !== 'boolean') return { error: 'signature_enabled must be a boolean' };
  if (hasHeaderInjectionChars(name) || hasHeaderInjectionChars(email_address)) {
    return { error: 'Name and email address cannot contain control characters' };
  }
  if (sender_name && hasHeaderInjectionChars(sender_name)) {
    return { error: 'Sender name cannot contain control characters' };
  }

  const policy = await getConnectionPolicy();

  if (imap_host) {
    const err = (await validateHost(imap_host, { allowPrivate: policy.allowPrivateHosts }))
      || (!policy.allowNonstandardPorts && validatePort(imap_port, ALLOWED_IMAP_PORTS));
    if (err) return { error: `IMAP: ${err}` };
  }
  if (smtp_host) {
    const err = (await validateHost(smtp_host, { allowPrivate: policy.allowPrivateHosts }))
      || (!policy.allowNonstandardPorts && validatePort(smtp_port, ALLOWED_SMTP_PORTS));
    if (err) return { error: `SMTP: ${err}` };
  }

  return { iconValue };
}

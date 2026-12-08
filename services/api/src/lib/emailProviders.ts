/**
 * Who runs a mailbox, worked out from the address, so a company types its address and one password
 * instead of server names and ports.
 *
 * Well-known domains are answered from the list; a company's own domain from where its mail is delivered
 * (its MX records). Only DNS is asked: nothing is sent to the mail provider. The settings are still proved
 * by signing in (lib/credentialCheck.ts), and anything not recognised is entered by hand.
 */

import { resolveMx } from 'dns/promises';

export type MailKind =
  | 'google' | 'zoho' | 'yahoo' | 'icloud' | 'hostinger' | 'titan' | 'namecheap' | 'godaddy' | 'microsoft' | 'other';

export interface DetectedMailbox {
  kind: MailKind;
  /** How to save it: null when it cannot be connected here (Microsoft) or is not recognised. */
  provider: 'google_workspace' | 'smtp' | null;
  /** Server settings for 'smtp' accounts. */
  settings: { host: string; port: number; imap_host: string } | null;
  /** The provider's own page for creating the password, when there is one. */
  help_url: string | null;
}

type MxLookup = (domain: string) => Promise<string[]>;

const realLookup: MxLookup = async (domain) => {
  let timer: NodeJS.Timeout | undefined;
  const tooSlow = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 5_000); });
  try {
    const records = await Promise.race([resolveMx(domain), tooSlow]);
    return records.sort((a, b) => a.priority - b.priority).map((r) => r.exchange);
  } finally {
    clearTimeout(timer);
  }
};
let lookupMx: MxLookup = realLookup;

/** Tests replace DNS. */
export function setMxLookup(f?: MxLookup): void {
  lookupMx = f ?? realLookup;
}

const none = (kind: MailKind): DetectedMailbox => ({ kind, provider: null, settings: null, help_url: null });
const server = (kind: MailKind, host: string, port: number, imapHost: string, helpUrl: string | null = null): DetectedMailbox =>
  ({ kind, provider: 'smtp', settings: { host, port, imap_host: imapHost }, help_url: helpUrl });

const google = (): DetectedMailbox =>
  ({ kind: 'google', provider: 'google_workspace', settings: null, help_url: 'https://myaccount.google.com/apppasswords' });

/** Zoho keeps each region's accounts on that region's servers; a company domain uses the "pro" ones. */
const zoho = (region: string, personal: boolean): DetectedMailbox => server(
  'zoho', `smtp${personal ? '' : 'pro'}.zoho.${region}`, 465, `imap${personal ? '' : 'pro'}.zoho.${region}`,
  `https://accounts.zoho.${region}/home#security/app_password`);

const yahoo = () => server('yahoo', 'smtp.mail.yahoo.com', 465, 'imap.mail.yahoo.com', 'https://login.yahoo.com/account/security');
const icloud = () => server('icloud', 'smtp.mail.me.com', 587, 'imap.mail.me.com', 'https://account.apple.com/account/manage');

function byDomain(domain: string): DetectedMailbox | null {
  if (domain === 'gmail.com' || domain === 'googlemail.com') return google();
  if (/^(outlook|hotmail|live|msn)\.[a-z.]+$/.test(domain)) return none('microsoft');
  if (/^(yahoo|ymail|rocketmail)\.[a-z.]+$/.test(domain)) return yahoo();
  if (['icloud.com', 'me.com', 'mac.com'].includes(domain)) return icloud();
  const z = /^zoho(?:mail)?\.(com\.au|com|in|eu|jp)$/.exec(domain);
  if (z) return zoho(z[1], true);
  return null;
}

function byMx(host: string): DetectedMailbox | null {
  if (/(^|\.)(google|googlemail)\.com$/.test(host)) return google();
  if (/\.protection\.outlook\.com$/.test(host)) return none('microsoft');
  const z = /(^|\.)zoho\.(com\.au|com|in|eu|jp)$/.exec(host);
  if (z) return zoho(z[2], false);
  if (/\.yahoodns\.net$/.test(host)) return yahoo();
  if (/\.mail\.icloud\.com$/.test(host)) return icloud();
  if (/\.hostinger\.(com|in)$/.test(host)) return server('hostinger', 'smtp.hostinger.com', 465, 'imap.hostinger.com');
  if (/\.titan\.email$/.test(host)) return server('titan', 'smtp.titan.email', 465, 'imap.titan.email');
  if (/\.privateemail\.com$/.test(host)) return server('namecheap', 'mail.privateemail.com', 465, 'mail.privateemail.com');
  if (/\.secureserver\.net$/.test(host)) return server('godaddy', 'smtpout.secureserver.net', 465, 'imap.secureserver.net');
  return null;
}

export async function detectMailbox(email: string): Promise<DetectedMailbox> {
  const domain = email.slice(email.lastIndexOf('@') + 1).trim().toLowerCase().replace(/\.$/, '');
  const known = byDomain(domain);
  if (known) return known;
  let hosts: string[];
  try {
    hosts = await lookupMx(domain);
  } catch {
    return none('other');
  }
  for (const h of hosts) {
    const found = byMx(h.toLowerCase().replace(/\.$/, ''));
    if (found) return found;
  }
  return none('other');
}

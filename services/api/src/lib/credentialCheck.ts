/**
 * "Verify" for connected accounts (SaaS phase 3, slice 3.4): one real,
 * read-only call to the provider with the customer's credential.
 *
 *   anthropic         GET /v1/models               (API key accepted?)
 *   apollo            GET /v1/auth/health          (is_logged_in)
 *   twilio            GET /Accounts/{sid}.json     (SID + token, account active)
 *   google_workspace  SMTP login, smtp.gmail.com:587 STARTTLS, then IMAP
 *                     login (replies and opt-outs are read from the mailbox)
 *   smtp              SMTP login to the customer's server — only after its
 *                     name resolves exclusively to public addresses, and the
 *                     connection goes to the address we checked (no DNS
 *                     rebinding between check and connect). Ports 25, 465,
 *                     587, 2525 only. Then the same for its IMAP server
 *                     (port 993), when one is given.
 *
 * Nothing is sent. Error text shown to the customer never includes the
 * secret. Tests replace the network with setCredentialCheckHooks().
 */

import { lookup } from 'dns/promises';
import nodemailer from 'nodemailer';
import { connect as tlsConnect } from 'tls';

import { isPrivateAddress } from './websiteReader';

export interface CheckResult {
  ok: boolean;
  /** Why it failed, in words the customer can act on. */
  error?: string;
  /**
   * The provider could not be reached or had a bad moment (timeout, 5xx,
   * 429, DNS, connection refused): says nothing about the credential. The
   * periodic re-check leaves a VERIFIED account alone on these instead of
   * switching sending off for a provider hiccup.
   */
  transient?: boolean;
}

export interface SmtpTarget {
  host: string;          // address to connect to (an IP for customer servers)
  servername: string;    // name to verify the TLS certificate against
  port: number;
  user: string;
  pass: string;
}

export interface ImapTarget {
  host: string;
  servername: string;
  port: number;
  user: string;
  pass: string;
}

interface Hooks {
  fetch: typeof fetch;
  resolve: (host: string) => Promise<string[]>;
  smtpVerify: (t: SmtpTarget) => Promise<void>;
  imapVerify: (t: ImapTarget) => Promise<void>;
}

/** A busy server says nothing about the password: the daily re-check must not switch sending off. */
export function imapBusy(answer: string): boolean {
  return /^a1 NO .*(\[(UNAVAILABLE|LIMIT|INUSE|SERVERBUG)\]|too many|try again|temporar)/i.test(answer);
}

/**
 * Sign in to a mailbox over IMAP (TLS) and leave. The name and password go as IMAP "literals" (a byte
 * count, then the bytes), so no character in them can be read as part of the command.
 */
export function imapLogin(t: ImapTarget): Promise<void> {
  return new Promise((resolve, reject) => {
    const user = Buffer.from(t.user, 'utf8');
    const pass = Buffer.from(t.pass, 'utf8');
    const socket = tlsConnect({ host: t.host, port: t.port, servername: t.servername });
    let buffer = '';
    let step = 0;
    let settled = false;
    const finish = (error?: Error & { code?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!error) socket.end('a2 LOGOUT\r\n');
      socket.destroySoon();
      if (error) reject(error); else resolve();
    };
    const fail = (code: string, message: string) => finish(Object.assign(new Error(message), { code }));
    const timer = setTimeout(() => fail('ETIMEDOUT', 'the mail server did not answer'), 15_000);
    socket.on('error', (e) => fail('ECONNECTION', e.message));
    socket.on('close', () => fail('ECONNECTION', 'the mail server closed the connection'));
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      if (buffer.length > 65_536) return fail('ECONNECTION', 'unexpected answer from the mail server');
      let end: number;
      while (!settled && (end = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (step === 0) {
          if (!/^\* OK/i.test(line)) return fail('ECONNECTION', 'the mail server refused the connection');
          socket.write(`a1 LOGIN {${user.length}}\r\n`);
          step = 1;
        } else if (/^a1 OK/i.test(line)) {
          finish();
        } else if (imapBusy(line)) {
          fail('ECONNECTION', 'the mail server is busy');
        } else if (/^a1 (NO|BAD)/i.test(line)) {
          fail('EAUTH', 'the mail server rejected the sign-in');
        } else if (line.startsWith('+') && step === 1) {
          socket.write(Buffer.concat([user, Buffer.from(` {${pass.length}}\r\n`)]));
          step = 2;
        } else if (line.startsWith('+') && step === 2) {
          socket.write(Buffer.concat([pass, Buffer.from('\r\n')]));
          step = 3;
        }
      }
    });
  });
}

const defaults: Hooks = {
  fetch: (...a) => fetch(...a),
  resolve: async (host) => (await lookup(host, { all: true, verbatim: true })).map((r) => r.address),
  smtpVerify: async (t) => {
    const transport = nodemailer.createTransport({
      host: t.host,
      port: t.port,
      secure: t.port === 465,
      requireTLS: t.port !== 465 && t.port !== 25,
      auth: { user: t.user, pass: t.pass },
      tls: { servername: t.servername },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    try {
      await transport.verify();
    } finally {
      transport.close();
    }
  },
  imapVerify: imapLogin,
};
let hooks: Hooks = defaults;

export function setCredentialCheckHooks(h: Partial<Hooks>): void {
  hooks = { ...defaults, ...h };
}

/** Providers this module can check. */
export const CHECKABLE = new Set(['anthropic', 'apollo', 'twilio', 'google_workspace', 'smtp', 'elevenlabs']);

export const SMTP_PORTS = new Set([25, 465, 587, 2525]);
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const TIMEOUT_MS = 10_000;

type Strings = Record<string, string>;
type Meta = Record<string, unknown>;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** Strip anything that could echo a secret back, and keep it short. */
function clean(message: string, secret: Strings): string {
  let m = message;
  for (const v of Object.values(secret)) if (v && v.length >= 4) m = m.split(v).join('•••');
  return m.replace(/\s+/g, ' ').trim().slice(0, 300);
}

async function http(url: string, init: RequestInit): Promise<Response> {
  return hooks.fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
}

async function checkAnthropic(secret: Strings): Promise<CheckResult> {
  const r = await http('https://api.anthropic.com/v1/models?limit=1', {
    headers: { 'x-api-key': secret.api_key ?? '', 'anthropic-version': '2023-06-01' },
  });
  if (r.ok) return { ok: true };
  if (r.status === 401 || r.status === 403) return { ok: false, error: 'Anthropic rejected this API key.' };
  return { ok: false, error: `Anthropic answered ${r.status}; try again in a minute.`, transient: true };
}

async function checkApollo(secret: Strings): Promise<CheckResult> {
  const r = await http('https://api.apollo.io/v1/auth/health', {
    headers: { 'X-Api-Key': secret.api_key ?? '', 'Cache-Control': 'no-cache' },
  });
  if (r.status === 401 || r.status === 403) return { ok: false, error: 'Apollo rejected this API key.' };
  if (!r.ok) return { ok: false, error: `Apollo answered ${r.status}; try again in a minute.`, transient: true };
  const body = (await r.json().catch(() => ({}))) as { is_logged_in?: boolean };
  return body.is_logged_in ? { ok: true } : { ok: false, error: 'Apollo did not accept this API key.' };
}

async function checkTwilio(secret: Strings, meta: Meta): Promise<CheckResult> {
  const sid = str(meta.account_id);
  if (!/^AC[0-9a-fA-F]{32}$/.test(sid)) return { ok: false, error: 'The Account SID must start with AC and have 34 characters.' };
  const from = str(meta.whatsapp_from).replace(/^whatsapp:/i, '').replace(/[\s()-]/g, '');
  const voiceFrom = str(meta.voice_from).replace(/[\s()-]/g, '');
  const e164 = /^\+[1-9]\d{6,14}$/;
  if (!from && !voiceFrom) return { ok: false, error: 'Give a WhatsApp number, a phone number for calls, or both.' };
  if (from && !e164.test(from)) return { ok: false, error: 'Give the WhatsApp number in international format, e.g. +51987654321.' };
  if (voiceFrom && !e164.test(voiceFrom)) return { ok: false, error: 'Give the phone number for calls in international format, e.g. +51987654321.' };
  const auth = Buffer.from(`${sid}:${secret.auth_token ?? ''}`).toString('base64');
  const r = await http(`https://api.twilio.com/2010-04-01/Accounts/${sid}.json`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (r.status === 401 || r.status === 403 || r.status === 404) {
    return { ok: false, error: 'Twilio rejected this Account SID and auth token.' };
  }
  if (!r.ok) return { ok: false, error: `Twilio answered ${r.status}; try again in a minute.`, transient: true };
  const body = (await r.json().catch(() => ({}))) as { status?: string };
  if (body.status && body.status !== 'active') return { ok: false, error: `This Twilio account is ${body.status}.` };
  if (voiceFrom) {
    // The number must be one this account can call FROM: bought in it, or verified as a caller ID.
    const q = `PhoneNumber=${encodeURIComponent(voiceFrom)}`;
    for (const list of ['IncomingPhoneNumbers', 'OutgoingCallerIds']) {
      const lr = await http(`https://api.twilio.com/2010-04-01/Accounts/${sid}/${list}.json?${q}`, { headers: { Authorization: `Basic ${auth}` } });
      if (!lr.ok) return { ok: false, error: `Twilio answered ${lr.status}; try again in a minute.`, transient: true };
      const found = (await lr.json().catch(() => ({}))) as Record<string, unknown[]>;
      const items = found.incoming_phone_numbers ?? found.outgoing_caller_ids ?? [];
      if (items.length > 0) return { ok: true };
    }
    return { ok: false, error: `${voiceFrom} is not a number in this Twilio account. Buy it in Twilio, or verify it there as a caller ID.` };
  }
  return { ok: true };
}

/** ElevenLabs: the key works, and every voice named in the settings is in the account. */
async function checkElevenLabs(secret: Strings, meta: Meta): Promise<CheckResult> {
  const key = secret.api_key ?? '';
  const voices = [...new Set(Object.entries(meta)
    .filter(([k]) => k === 'voice_id' || k.startsWith('voice_id_'))
    .map(([, v]) => str(v)).filter(Boolean))].slice(0, 8);
  const urls = voices.length ? voices.map((v) => `https://api.elevenlabs.io/v1/voices/${encodeURIComponent(v)}`) : ['https://api.elevenlabs.io/v1/user'];
  for (const url of urls) {
    const r = await http(url, { headers: { 'xi-api-key': key } });
    if (r.status === 401) return { ok: false, error: 'ElevenLabs rejected this API key.' };
    if (r.status === 404 || r.status === 422) return { ok: false, error: 'A voice ID you entered was not found in your ElevenLabs account. Add the voice to your account first.' };
    if (r.status === 403) return { ok: false, error: 'This ElevenLabs key is not allowed to use voices. Give it access to Text to Speech, Speech to Text and Voices.' };
    if (!r.ok) return { ok: false, error: `ElevenLabs answered ${r.status}; try again in a minute.`, transient: true };
  }
  return { ok: true };
}

/** The customer's SMTP server, checked to be public before we connect. */
export async function resolvePublicSmtp(meta: Meta): Promise<{ host: string; ip: string; port: number } | CheckResult> {
  const host = str(meta.host).toLowerCase().replace(/\.$/, '');
  const port = Number(str(meta.port) || 587);
  if (!HOSTNAME.test(host)) return { ok: false, error: 'Give the mail server as a name, e.g. smtp.yourprovider.com.' };
  if (!SMTP_PORTS.has(port)) return { ok: false, error: 'Use port 587, 465, 2525 or 25.' };
  let ips: string[];
  try {
    ips = await hooks.resolve(host);
  } catch {
    return { ok: false, error: `Could not find the mail server ${host}.`, transient: true };
  }
  if (!ips.length || ips.some(isPrivateAddress)) {
    return { ok: false, error: `${host} is not a public mail server.` };
  }
  return { host, ip: ips[0], port };
}

async function checkSmtp(provider: string, secret: Strings, meta: Meta): Promise<CheckResult> {
  let target: SmtpTarget;
  if (provider === 'google_workspace') {
    const email = str(meta.email);
    if (!email.includes('@')) return { ok: false, error: 'Give the sending address.' };
    target = { host: 'smtp.gmail.com', servername: 'smtp.gmail.com', port: 587, user: email, pass: secret.app_password ?? '' };
  } else {
    const r = await resolvePublicSmtp(meta);
    if ('ok' in r) return r;
    target = { host: r.ip, servername: r.host, port: r.port, user: str(meta.username), pass: secret.password ?? '' };
  }
  try {
    await hooks.smtpVerify(target);
  } catch (e) {
    const err = e as { responseCode?: number; code?: string; message?: string };
    if (err.responseCode === 535 || err.code === 'EAUTH') {
      return {
        ok: false,
        error: provider === 'google_workspace'
          ? 'Google rejected the address or app password. Use an app password, not your normal password.'
          : 'The mail server rejected the username or password.',
      };
    }
    if (err.code === 'ETIMEDOUT' || err.code === 'ECONNECTION' || err.code === 'ESOCKET') {
      return { ok: false, error: 'Could not reach the mail server on that port.', transient: true };
    }
    return { ok: false, error: clean(`The mail server said: ${err.message ?? 'unknown error'}`, secret) };
  }
  return checkImap(provider, target, meta);
}

/** Replies and opt-outs are read from the mailbox, so an account that sends must also be readable. */
async function checkImap(provider: string, smtp: SmtpTarget, meta: Meta): Promise<CheckResult> {
  let target: ImapTarget;
  if (provider === 'google_workspace') {
    target = { host: 'imap.gmail.com', servername: 'imap.gmail.com', port: 993, user: smtp.user, pass: smtp.pass };
  } else {
    const host = str(meta.imap_host).toLowerCase().replace(/\.$/, '');
    if (!host) return { ok: true }; // no reply reading asked for: the form says what that means
    if (!HOSTNAME.test(host)) return { ok: false, error: 'Give the IMAP server as a name, e.g. imap.yourprovider.com.' };
    if (Number(str(meta.imap_port) || 993) !== 993) return { ok: false, error: 'The IMAP server must use port 993.' };
    let ips: string[];
    try {
      ips = await hooks.resolve(host);
    } catch {
      return { ok: false, error: `Could not find the mail server ${host}.`, transient: true };
    }
    if (!ips.length || ips.some(isPrivateAddress)) return { ok: false, error: `${host} is not a public mail server.` };
    target = { host: ips[0], servername: host, port: 993, user: smtp.user, pass: smtp.pass };
  }
  try {
    await hooks.imapVerify(target);
    return { ok: true };
  } catch (e) {
    if ((e as { code?: string }).code === 'EAUTH') {
      return { ok: false, error: 'Sending works, but the mailbox refused the sign-in for reading replies. Turn on IMAP access in your mail settings, then check again.' };
    }
    return { ok: false, error: 'Sending works, but the mailbox could not be reached to read replies.', transient: true };
  }
}

/** Check one credential. Returns null when the provider can't be checked. */
export async function checkCredential(provider: string, secret: Strings, meta: Meta): Promise<CheckResult | null> {
  try {
    switch (provider) {
      case 'anthropic': return await checkAnthropic(secret);
      case 'apollo': return await checkApollo(secret);
      case 'twilio': return await checkTwilio(secret, meta);
      case 'elevenlabs': return await checkElevenLabs(secret, meta);
      case 'google_workspace':
      case 'smtp': return await checkSmtp(provider, secret, meta);
      default: return null;
    }
  } catch (e) {
    const name = (e as Error)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, error: 'The provider did not answer in time; try again.', transient: true };
    return { ok: false, error: clean(`Could not check this account: ${(e as Error)?.message ?? 'unknown error'}`, secret), transient: true };
  }
}

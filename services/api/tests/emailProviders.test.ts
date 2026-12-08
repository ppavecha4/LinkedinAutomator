/** Working out who runs a mailbox from the address. DNS is faked; nothing leaves the machine. */

import { afterEach, describe, expect, it } from 'vitest';

import { detectMailbox, setMxLookup } from '../src/lib/emailProviders';

afterEach(() => setMxLookup());

const delivering = (...hosts: string[]) => setMxLookup(async () => hosts);

describe('detectMailbox', () => {
  it('knows the well-known addresses without asking DNS', async () => {
    setMxLookup(async () => { throw new Error('DNS must not be asked'); });
    expect(await detectMailbox('ana@gmail.com')).toMatchObject({ kind: 'google', provider: 'google_workspace' });
    expect(await detectMailbox('ana@yahoo.co.in')).toMatchObject({ kind: 'yahoo', provider: 'smtp' });
    expect(await detectMailbox('ana@zohomail.in')).toMatchObject({ kind: 'zoho', settings: { host: 'smtp.zoho.in', port: 465, imap_host: 'imap.zoho.in' } });
    for (const address of ['ana@outlook.com', 'ana@hotmail.co.uk', 'ana@live.com']) {
      expect(await detectMailbox(address)).toMatchObject({ kind: 'microsoft', provider: null });
    }
  });

  it.each([
    ['aspmx.l.google.com', 'google', 'google_workspace'],
    ['smtp.google.com', 'google', 'google_workspace'],
    ['acme-test.mail.protection.outlook.com', 'microsoft', null],
    ['mx1.hostinger.com', 'hostinger', 'smtp'],
    ['mx1.titan.email', 'titan', 'smtp'],
    ['mx1.privateemail.com', 'namecheap', 'smtp'],
    ['smtp.secureserver.net', 'godaddy', 'smtp'],
  ])('a company domain delivered to %s is %s', async (host, kind, provider) => {
    delivering(host);
    expect(await detectMailbox('ana@acme.test')).toMatchObject({ kind, provider });
  });

  it('a company domain on Zoho uses the business servers of its region', async () => {
    delivering('mx.zoho.eu.');
    expect((await detectMailbox('ana@acme.test')).settings).toEqual({ host: 'smtppro.zoho.eu', port: 465, imap_host: 'imappro.zoho.eu' });
  });

  it('does not guess: an unknown or look-alike host, or no DNS answer, is entered by hand', async () => {
    for (const host of ['mx.example-mail.test', 'google.com.attacker.test', 'notgoogle.com']) {
      delivering(host);
      expect(await detectMailbox('ana@acme.test')).toEqual({ kind: 'other', provider: null, settings: null, help_url: null });
    }
    setMxLookup(async () => { throw new Error('ENOTFOUND'); });
    expect((await detectMailbox('ana@nowhere.test')).kind).toBe('other');
  });
});

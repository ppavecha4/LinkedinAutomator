/**
 * Connect a mailbox in two steps: type the address, then do what that provider needs and paste one
 * password. The server works out the provider and its settings from the address
 * (POST /api/credentials/detect-email); saving and checking are the same as the manual form, which is
 * still there for anything not recognised.
 */

import { ExternalLink, Loader2, ShieldCheck } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';

import { t, tServer } from '../../i18n';
import { useSaveCredential, useVerifyCredential } from '../../hooks/useWorkspace';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/authContext';
import type { Credential } from '../../lib/workspace';
import { Field } from '../profile/fields';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';

type MailKind = 'google' | 'zoho' | 'yahoo' | 'icloud' | 'hostinger' | 'titan' | 'namecheap' | 'godaddy' | 'microsoft' | 'other';

interface Detected {
  kind: MailKind;
  provider: 'google_workspace' | 'smtp' | null;
  settings: { host: string; port: number; imap_host: string } | null;
  help_url: string | null;
}

const PROVIDER_NAME: Record<MailKind, string> = {
  google: 'Google', zoho: 'Zoho Mail', yahoo: 'Yahoo Mail', icloud: 'iCloud Mail', hostinger: 'Hostinger',
  titan: 'Titan', namecheap: 'Namecheap Private Email', godaddy: 'GoDaddy', microsoft: 'Microsoft', other: '',
};

const TWO_STEP_URL = 'https://myaccount.google.com/signinoptions/two-step-verification';

interface Step {
  text: string;
  link?: { label: string; url: string };
}

/** What this provider needs before the password will work, and what to call the password. */
function guide(found: Detected): { steps: Step[]; passwordLabel: string } {
  const link = (label: string) => (found.help_url ? { label, url: found.help_url } : undefined);
  switch (found.kind) {
    case 'google':
      return {
        passwordLabel: t('App password'),
        steps: [
          { text: t('Turn on 2-Step Verification for this Google account, if it is not on yet.'), link: { label: t('Open 2-Step Verification'), url: TWO_STEP_URL } },
          { text: t('Create an app password called AmiReach and copy the 16 letters.'), link: link(t('Open app passwords')) },
          { text: t('Paste it below. Your normal Google password will not work.') },
        ],
      };
    case 'zoho':
      return {
        passwordLabel: t('Password'),
        steps: [
          { text: t('In Zoho Mail, open Settings › Mail Accounts and turn on IMAP access.') },
          { text: t('If you sign in with two steps, create an app password and use that. Otherwise use your mailbox password.'), link: link(t('Open app passwords')) },
        ],
      };
    case 'yahoo':
    case 'icloud':
      return {
        passwordLabel: t('App password'),
        steps: [
          { text: t('On your account’s security page, create an app password called AmiReach.'), link: link(t('Open the security page')) },
          { text: t('Paste it below. Your normal password will not work.') },
        ],
      };
    default:
      return { passwordLabel: t('Password'), steps: [{ text: t('Enter the password you use to open this mailbox.') }] };
  }
}

export function ConnectEmail({ current, onClose, onManual }: {
  current: Credential | undefined;
  onClose: () => void;
  /** Open the full settings form instead, with this address filled in. */
  onManual: (address: string) => void;
}): React.ReactElement {
  const [address, setAddress] = React.useState(String(current?.meta.email ?? current?.meta.from_email ?? ''));
  const [found, setFound] = React.useState<Detected | null>(null);
  const [password, setPassword] = React.useState('');
  const [name, setName] = React.useState(String(current?.meta.from_name ?? ''));
  const [error, setError] = React.useState<string | null>(null);
  const [looking, setLooking] = React.useState(false);
  const save = useSaveCredential();
  const verify = useVerifyCredential();
  const busy = looking || save.isPending || verify.isPending;
  const email = address.trim();

  async function lookUp() {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError(t('Give your email address.'));
      return;
    }
    setLooking(true);
    try {
      setFound((await api.post<Detected>('/api/credentials/detect-email', { email })).data);
    } catch (e) {
      setError(errorMessage(e, t('Could not look up this address. Try again.')));
    } finally {
      setLooking(false);
    }
  }

  async function connect(d: Detected) {
    // Google and Yahoo show app passwords in groups; the spaces are not part of them.
    const secret = d.kind === 'google' || d.kind === 'yahoo' ? password.replace(/\s+/g, '') : password.trim();
    if (!secret) {
      setError(t('{label} is required.', { label: guide(d).passwordLabel }));
      return;
    }
    const from: Record<string, string> = name.trim() ? { from_name: name.trim() } : {};
    try {
      const saved = await save.mutateAsync(
        d.provider === 'google_workspace'
          ? { provider: 'google_workspace', secret: { app_password: secret }, meta: { email, ...from } }
          : { provider: 'smtp', secret: { password: secret }, meta: { from_email: email, ...from, ...d.settings!, username: email, imap_port: 993 } },
      );
      const checked = await verify.mutateAsync(saved.id);
      if (checked.status === 'VERIFIED') {
        toast.success(t('{title} connected and verified', { title: t('Email') }));
        onClose();
      } else {
        setError(t('Saved, but the check failed: {reason}', { reason: checked.last_error ? tServer(checked.last_error) : t('unknown reason') }));
      }
    } catch (e) {
      setError(errorMessage(e, t('Could not save. Check the fields and try again.')));
    }
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!found) void lookUp();
    else if (found.provider) void connect(found);
    else if (found.kind === 'other') onManual(email);
  }

  const back = () => { setFound(null); setPassword(''); setError(null); };
  const how = found?.provider ? guide(found) : null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{current ? t('Update {title}', { title: t('Email') }) : t('Connect {title}', { title: t('Email') })}</DialogTitle>
          <DialogDescription>
            {!found ? t('Type the address you want to send from. We work out the settings for you.')
              : found.provider ? t('{address} · mail run by {provider}', { address: email, provider: PROVIDER_NAME[found.kind] })
              : email}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" autoComplete="off" noValidate>
          {!found && (
            <Field label={t('Your email address')} htmlFor="ce-address">
              <input id="ce-address" className="input" type="email" dir="ltr" autoComplete="email" autoFocus
                placeholder="sales@yourcompany.com" value={address} onChange={(e) => setAddress(e.target.value)} />
            </Field>
          )}

          {how && (
            <>
              <ol className="space-y-3">
                {how.steps.map((s, i) => (
                  <li key={s.text} className="flex gap-3 text-sm">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary" aria-hidden="true">{i + 1}</span>
                    <div className="min-w-0">
                      <p>{s.text}</p>
                      {s.link && (
                        <a className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline" href={s.link.url} target="_blank" rel="noopener noreferrer">
                          {s.link.label}<ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
              <Field label={how.passwordLabel} htmlFor="ce-password">
                <input id="ce-password" className="input font-mono text-sm" type="password" dir="ltr" autoComplete="new-password" autoFocus
                  value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
              <Field label={`${t('Sender name')} ${t('(optional)')}`} htmlFor="ce-name">
                <input id="ce-name" className="input" placeholder={t('Ana Torres')} value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <p className="flex items-start gap-2 text-xs text-muted-foreground">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {t('Keys are encrypted before they are stored, tied to your organization, and never shown again.')}
              </p>
            </>
          )}

          {found?.kind === 'microsoft' && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
              {t('Microsoft 365 and Outlook mailboxes can’t be connected yet: Microsoft is ending password sign-in for apps like this one. Use a Google or Zoho address for now.')}
            </p>
          )}
          {found?.kind === 'other' && (
            <p className="text-sm">{t('We don’t recognise this mail provider. Your email host can tell you the two server names we need.')}</p>
          )}

          {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-sm text-destructive">{error}</p>}

          {found && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <button type="button" className="text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={back}>{t('Use a different address')}</button>
              {found.kind !== 'other' && (
                <button type="button" className="text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => onManual(email)}>{t('Enter the settings myself')}</button>
              )}
            </div>
          )}

          <DialogFooter>
            <button type="button" className="btn-ghost" onClick={onClose}>{t('Cancel')}</button>
            {found?.kind !== 'microsoft' && (
              <button type="submit" className="btn-primary" disabled={busy}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {!found ? t('Continue') : found.kind === 'other' ? t('Enter the settings') : verify.isPending ? t('Checking…') : t('Connect')}
              </button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

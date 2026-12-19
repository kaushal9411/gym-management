'use client';

import * as React from 'react';
import { toast } from 'sonner';
import { CheckCircle2, XCircle } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { toAdminServiceError } from '@/features/auth/services/api-client';
import { Chip, Panel } from '@/features/dashboard/components/ui';
import { ConfirmRow, CopyButton } from '@/features/payments/components/pay-kit';
import { SecretField, ToggleSwitch } from '@/features/settings/components/controls';
import { FIELD, Field, fmtDateTime } from '@/features/shell/components/page-kit';
import { ErrorNote } from '@/features/tenants/components/detail/tabs/_shared/kit';
import { cn } from '@/lib/utils';
import {
  useRegenerateWhatsAppVerifyToken,
  useRemoveWhatsAppConfig,
  useSaveWhatsAppConfig,
  useTestWhatsApp,
  useWhatsAppConfig,
} from '../hooks/use-whatsapp';
import type { TestWhatsAppResult, WhatsAppConfigSource } from '../types';

const NUMERIC_ID = /^\d{5,30}$/;
const VERSION = /^v\d{1,3}\.\d{1,2}$/;

const SOURCE_TEXT: Record<WhatsAppConfigSource, string> = {
  database: 'Using the credentials saved here.',
  environment: "Using the server's META_WA_* environment variables.",
  mixed: 'Using saved values, with the rest from environment variables.',
  none: 'Not configured — WhatsApp messages cannot be sent until the Phone number ID and Access token are added.',
};

const RESULT_CLASS = {
  ok: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200',
  bad: 'border-red-300 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200',
};

/**
 * Meta WhatsApp Cloud API credentials (Razorpay-card style): labelled fields, write-only secrets with Replace, webhook
 * URL + verify token with copy, a test sender. Everything is credential-driven — switching from Meta's sandbox to
 * production is only new values here (or in META_WA_* env vars).
 */
export function WhatsAppCard({ canManage }: { canManage: boolean }) {
  const q = useWhatsAppConfig();
  const save = useSaveWhatsAppConfig();
  const remove = useRemoveWhatsAppConfig();
  const regenerate = useRegenerateWhatsAppVerifyToken();
  const test = useTestWhatsApp();

  // null = untouched (show stored); secrets hold only what was typed ('' = keep stored).
  const [phoneDraft, setPhoneDraft] = React.useState<string | null>(null);
  const [wabaDraft, setWabaDraft] = React.useState<string | null>(null);
  const [versionDraft, setVersionDraft] = React.useState<string | null>(null);
  const [tokenDraft, setTokenDraft] = React.useState('');
  const [secretDraft, setSecretDraft] = React.useState('');
  const [enabledDraft, setEnabledDraft] = React.useState<boolean | null>(null);
  const [epoch, setEpoch] = React.useState(0);
  const [confirm, setConfirm] = React.useState<'remove' | 'regenerate' | null>(null);
  const [testTo, setTestTo] = React.useState('');
  const [testTemplate, setTestTemplate] = React.useState('hello_world');
  const [testLang, setTestLang] = React.useState('en_US');
  const [result, setResult] = React.useState<TestWhatsAppResult | null>(null);

  const d = q.data;
  if (q.isPending) return <Skeleton className="h-96 rounded-[14px]" />;
  if (q.isError || !d) return <ErrorNote what="WhatsApp settings" message={q.error?.message} onRetry={() => void q.refetch()} />;

  const storedPhone = d.savedHere.phoneNumberId ? d.phoneNumberId ?? '' : '';
  const storedWaba = d.savedHere.wabaId ? d.wabaId ?? '' : '';
  const storedVersion = d.savedHere.graphApiVersion ? d.graphApiVersion : '';
  const phone = (phoneDraft ?? storedPhone).trim();
  const waba = (wabaDraft ?? storedWaba).trim();
  const version = (versionDraft ?? storedVersion).trim();
  const enabled = enabledDraft ?? d.enabled;
  const phoneError = phone && !NUMERIC_ID.test(phone) ? 'Use the numeric Phone number ID from WhatsApp > API Setup (not the phone number itself).' : null;
  const wabaError = waba && !NUMERIC_ID.test(waba) ? 'Use the numeric WhatsApp Business Account ID.' : null;
  const versionError = version && !VERSION.test(version) ? 'Looks like v25.0' : null;
  const tokenTyped = tokenDraft.trim();
  const secretTyped = secretDraft.trim();
  const dirty =
    (phoneDraft !== null && phone !== storedPhone) ||
    (wabaDraft !== null && waba !== storedWaba) ||
    (versionDraft !== null && version !== storedVersion) ||
    tokenTyped !== '' ||
    secretTyped !== '' ||
    (enabledDraft !== null && enabledDraft !== d.enabled);
  const busy = save.isPending || remove.isPending || regenerate.isPending || test.isPending;
  const canSave = canManage && dirty && !busy && !phoneError && !wabaError && !versionError;
  const hasSaved = d.savedHere.phoneNumberId || d.savedHere.wabaId || d.accessTokenSource === 'database' || d.appSecretSource === 'database' || !!d.verifyToken;

  const resetDrafts = () => {
    setPhoneDraft(null); setWabaDraft(null); setVersionDraft(null); setTokenDraft(''); setSecretDraft(''); setEnabledDraft(null); setEpoch((e) => e + 1);
  };

  const onSave = async () => {
    try {
      await save.mutateAsync({
        ...(phoneDraft !== null ? { phoneNumberId: phone } : {}),
        ...(wabaDraft !== null ? { wabaId: waba } : {}),
        ...(versionDraft !== null ? { graphApiVersion: version } : {}),
        ...(tokenTyped ? { accessToken: tokenTyped } : {}),
        ...(secretTyped ? { appSecret: secretTyped } : {}),
        ...(enabledDraft !== null ? { enabled: enabledDraft } : {}),
      });
      resetDrafts();
      toast.success('WhatsApp settings saved');
    } catch (err) {
      toast.error(toAdminServiceError(err).message);
    }
  };

  const onConfirm = async () => {
    try {
      if (confirm === 'remove') {
        await remove.mutateAsync();
        resetDrafts();
        toast.success('Saved WhatsApp credentials removed');
      } else {
        await regenerate.mutateAsync();
        toast.success('New verify token generated — update it in the Meta dashboard');
      }
      setConfirm(null);
    } catch (err) {
      toast.error(toAdminServiceError(err).message);
    }
  };

  const onTest = async () => {
    setResult(null);
    try {
      setResult(await test.mutateAsync({ to: testTo.trim(), templateName: testTemplate.trim() || undefined, languageCode: testLang.trim() || undefined }));
    } catch (err) {
      setResult({ ok: false, error: toAdminServiceError(err).message });
    }
  };

  const statusChip = !d.enabled ? <Chip tone="slate">Switched off</Chip> : d.configured ? <Chip tone="green">Configured</Chip> : <Chip tone="amber">Not configured</Chip>;

  return (
    <Panel title="WhatsApp (Meta Cloud API)" hint="Every gym's WhatsApp notifications go out from this Meta WhatsApp Business account." right={statusChip}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-[13px]">
          <Chip tone={d.source === 'database' ? 'green' : d.source === 'none' ? 'slate' : 'blue'}>
            {d.source === 'database' ? 'Saved here' : d.source === 'environment' ? 'Environment' : d.source === 'mixed' ? 'Saved + environment' : 'Not configured'}
          </Chip>
          <span className="min-w-0 flex-1">{SOURCE_TEXT[d.source]}</span>
          {d.updatedAt ? <span className="text-xs text-muted-foreground">Updated {fmtDateTime(d.updatedAt)}</span> : null}
        </div>

        <p className="rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-[13px] text-sky-950 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-100">
          <b>Sandbox note:</b> with Meta&apos;s test phone number, messages only reach the up-to-5 recipient numbers you added and verified under WhatsApp &gt; API Setup, and only the sample <code>hello_world</code> template exists until you create your own. Going live later is just new credentials here — no code change.
        </p>

        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Phone number ID" htmlFor="wa-phone-id" hint={phoneError ? undefined : d.savedHere.phoneNumberId || !d.phoneNumberId ? 'WhatsApp > API Setup > "Phone number ID".' : `Environment value in use: ${d.phoneNumberId}`}>
            <input id="wa-phone-id" className={cn(FIELD, phoneError && 'border-destructive')} inputMode="numeric" autoComplete="off" spellCheck={false} placeholder="e.g. 106540352242922"
              value={phoneDraft ?? storedPhone} disabled={!canManage} aria-invalid={!!phoneError} onChange={(e) => setPhoneDraft(e.target.value)} />
            {phoneError ? <p className="text-xs text-destructive">{phoneError}</p> : null}
          </Field>
          <Field label="WhatsApp Business Account ID" htmlFor="wa-waba-id" hint={wabaError ? undefined : 'Optional — shown under API Setup; used for reference.'}>
            <input id="wa-waba-id" className={cn(FIELD, wabaError && 'border-destructive')} inputMode="numeric" autoComplete="off" spellCheck={false} placeholder="e.g. 102290129340398"
              value={wabaDraft ?? storedWaba} disabled={!canManage} aria-invalid={!!wabaError} onChange={(e) => setWabaDraft(e.target.value)} />
            {wabaError ? <p className="text-xs text-destructive">{wabaError}</p> : null}
          </Field>
          <Field label="Access token" htmlFor="wa-access-token" hint="Write-only. Sandbox tokens expire in 24h — use a permanent System User token in production.">
            <SecretField key={`token-${epoch}`} id="wa-access-token" hasStored={d.accessTokenSet}
              savedLabel={d.accessTokenSource === 'environment' ? `•••••• from environment${d.accessTokenLast4 ? ` (ending ${d.accessTokenLast4})` : ''}` : d.accessTokenLast4 ? `•••••• ending ${d.accessTokenLast4}` : '•••••• saved'}
              value={tokenDraft} onChange={setTokenDraft} disabled={!canManage} />
          </Field>
          <Field label="App secret" htmlFor="wa-app-secret" hint="Write-only. Meta App > Settings > Basic — verifies that webhook calls really come from Meta.">
            <SecretField key={`secret-${epoch}`} id="wa-app-secret" hasStored={d.appSecretSet} savedLabel={d.appSecretSource === 'environment' ? '•••••• from environment' : '•••••• saved'}
              value={secretDraft} onChange={setSecretDraft} disabled={!canManage} />
          </Field>
          <Field label="Graph API version" htmlFor="wa-version" hint={versionError ?? `Blank = ${d.savedHere.graphApiVersion ? d.defaultGraphApiVersion : d.graphApiVersion} (default ${d.defaultGraphApiVersion}).`}>
            <input id="wa-version" className={cn(FIELD, versionError && 'border-destructive')} autoComplete="off" spellCheck={false} placeholder={d.defaultGraphApiVersion}
              value={versionDraft ?? storedVersion} disabled={!canManage} onChange={(e) => setVersionDraft(e.target.value)} />
          </Field>
          <div className="flex items-center justify-between gap-3 self-end rounded-lg border px-3 py-2">
            <label htmlFor="wa-enabled" className="min-w-0 text-[13px] font-medium">
              Send WhatsApp messages
              <span className="block text-xs font-normal text-muted-foreground">Turn off to pause every gym&apos;s WhatsApp without removing the credentials.</span>
            </label>
            <ToggleSwitch id="wa-enabled" label="Send WhatsApp messages" checked={enabled} disabled={!canManage} onChange={setEnabledDraft} />
          </div>
        </div>

        <div className="space-y-3 rounded-lg border p-3">
          <p className="text-[13px] font-semibold">Webhook (delivery &amp; read receipts)</p>
          <p className="text-xs text-muted-foreground">In the Meta app go to WhatsApp &gt; Configuration &gt; Webhook, paste the Callback URL and Verify token below, click Verify and save, then subscribe to the <b>messages</b> field.</p>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Callback URL" htmlFor="wa-webhook-url">
              <div className="flex items-center gap-1.5">
                <input id="wa-webhook-url" readOnly className={cn(FIELD, 'min-w-0 flex-1 bg-muted/40 font-mono text-xs')} value={d.webhookUrl} onFocus={(e) => e.currentTarget.select()} />
                <CopyButton value={d.webhookUrl} label="callback URL" showText />
              </div>
            </Field>
            <Field label="Verify token" htmlFor="wa-verify-token">
              <div className="flex items-center gap-1.5">
                <input id="wa-verify-token" readOnly className={cn(FIELD, 'min-w-0 flex-1 bg-muted/40 font-mono text-xs')} value={d.verifyToken ?? ''} placeholder="Not generated yet" onFocus={(e) => e.currentTarget.select()} />
                {d.verifyToken ? <CopyButton value={d.verifyToken} label="verify token" showText /> : null}
                {canManage ? (
                  <Button type="button" size="sm" variant="outline" disabled={busy || confirm !== null} onClick={() => (d.verifyToken ? setConfirm('regenerate') : void regenerate.mutateAsync().catch((err: unknown) => toast.error(toAdminServiceError(err).message)))}>
                    {d.verifyToken ? 'Regenerate' : 'Generate'}
                  </Button>
                ) : null}
              </div>
            </Field>
          </div>
        </div>

        {confirm ? (
          <ConfirmRow
            text={confirm === 'remove'
              ? 'Remove the saved WhatsApp credentials and verify token? WhatsApp falls back to the META_WA_* environment variables (or stops if none are set). The template mapping is kept.'
              : 'Generate a new verify token? The old one stops working — paste the new one into the Meta dashboard and verify again.'}
            confirmLabel={confirm === 'remove' ? 'Remove credentials' : 'Regenerate token'}
            busy={remove.isPending || regenerate.isPending}
            onCancel={() => setConfirm(null)}
            onConfirm={() => void onConfirm()}
          />
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void onSave()} disabled={!canSave}>{save.isPending ? 'Saving…' : 'Save'}</Button>
          {dirty ? <Button variant="ghost" onClick={resetDrafts} disabled={busy}>Discard</Button> : null}
          {hasSaved && canManage ? (
            <Button variant="ghost" className="ml-auto text-destructive hover:text-destructive" onClick={() => setConfirm('remove')} disabled={busy || confirm !== null}>Remove saved credentials</Button>
          ) : null}
        </div>

        <div className="space-y-3 rounded-lg border p-3">
          <p className="text-[13px] font-semibold">Send a test message</p>
          <div className="grid gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.6fr)_auto] md:items-end">
            <Field label="To (WhatsApp number)" htmlFor="wa-test-to" hint="10-digit Indian numbers get +91 automatically.">
              <input id="wa-test-to" className={FIELD} inputMode="tel" placeholder="+91 98765 43210" value={testTo} disabled={!canManage} onChange={(e) => setTestTo(e.target.value)} />
            </Field>
            <Field label="Template" htmlFor="wa-test-template">
              <input id="wa-test-template" className={FIELD} spellCheck={false} value={testTemplate} disabled={!canManage} onChange={(e) => setTestTemplate(e.target.value)} />
            </Field>
            <Field label="Language" htmlFor="wa-test-lang">
              <input id="wa-test-lang" className={FIELD} spellCheck={false} value={testLang} disabled={!canManage} onChange={(e) => setTestLang(e.target.value)} />
            </Field>
            <Button variant="outline" onClick={() => void onTest()} disabled={!canManage || busy || testTo.trim().length < 8 || dirty}>{test.isPending ? 'Sending…' : 'Send test'}</Button>
          </div>
          {dirty ? <p className="text-xs text-muted-foreground">Save your changes first — the test uses the saved credentials.</p> : null}
          {result ? (
            <p role="status" className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-[13px]', result.ok ? RESULT_CLASS.ok : RESULT_CLASS.bad)}>
              {result.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />}
              <span className="min-w-0 break-words">{result.ok ? `Sent — Meta accepted it (message id ${result.messageId}).` : result.error}</span>
            </p>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}

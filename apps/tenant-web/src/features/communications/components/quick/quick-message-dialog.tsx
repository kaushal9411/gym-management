'use client';

import * as React from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { LoadingButton } from '@/components/ui/loading-button';
import { Skeleton } from '@/components/ui/skeleton';
import { usePermissions } from '@/features/auth/hooks/use-permissions';
import { cn } from '@/lib/utils';
import { CHANNELS, COMMUNICATIONS_PERMISSIONS, COMMUNICATIONS_ROUTES, DISABLED_REASON_COPY, QUICK_START_CHANNELS, QUIET_CHANNELS } from '../../constants';
import { useAudiencePreview, useCommunicationsOverview } from '../../hooks/use-communications';
import { useComposer } from '../../hooks/use-composer';
import { useSendFlow } from '../../hooks/use-send-flow';
import { targetToComposer, type QuickTarget } from '../../lib/quick-target';
import type { Channel, CommunicationsOverview, DisabledReason } from '../../types';
import { Banner, ChannelDot, FieldError } from '../common';
import { channelStates } from '../send/channels-step';
import { MessageStep } from '../send/message-step';
import { SendErrorBanner } from '../send/send-actions';
import { ConfirmLargeSendDialog } from '../send/send-dialogs';

const fmt = (n: number) => n.toLocaleString('en-IN');
const noop = () => undefined;

/** Why one member cannot be reached on a channel. */
const NO_CONTACT: Record<Channel, string> = { PUSH: 'App not installed', IN_APP: 'Not available', EMAIL: 'No email', SMS: 'No mobile number', WHATSAPP: 'No mobile number' };

function recipientNames(target: QuickTarget, sample: string[], total: number | undefined): string {
  const names = target.kind === 'members' ? target.members.map((m) => m.name) : sample;
  const count = target.kind === 'members' ? names.length : (total ?? 0);
  const shown = names.slice(0, 3);
  return count > shown.length ? `${shown.join(', ')} and ${fmt(count - shown.length)} more` : shown.join(', ');
}

interface Guard {
  dirty: boolean;
  sending: boolean;
}

/**
 * Message members without leaving the page (member list, member detail, dashboard). Same composer, checks, limits and send
 * endpoint as the full Send page; only scheduling, drafts and audience building live there. Nothing is sent before Send is pressed.
 */
export function QuickMessageDialog({ target, onClose, onSent }: { target: QuickTarget | null; onClose: () => void; onSent?: () => void }) {
  // Typed text or a running send must not be lost to a stray click outside the window.
  const guard = React.useRef<Guard>({ dirty: false, sending: false });
  return (
    <Dialog open={target !== null} onOpenChange={(open) => (!open && !guard.current.sending ? onClose() : undefined)}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto p-4 sm:p-6"
        onInteractOutside={(e) => (guard.current.dirty || guard.current.sending ? e.preventDefault() : undefined)}
      >
        {target ? (
          <QuickMessageLoader
            target={target}
            guard={guard}
            onSent={() => {
              guard.current = { dirty: false, sending: false };
              onSent?.();
              onClose();
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface FormProps {
  target: QuickTarget;
  guard: React.MutableRefObject<Guard>;
  onSent: () => void;
}

/** Waits for the gym's channel state so the form opens with every channel that can send already on. */
function QuickMessageLoader(props: FormProps) {
  const { hasPermission } = usePermissions();
  const overview = useCommunicationsOverview(hasPermission(COMMUNICATIONS_PERMISSIONS.view));
  if (overview.isLoading) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Send message</DialogTitle>
          <DialogDescription>Checking which channels are on…</DialogDescription>
        </DialogHeader>
        <Skeleton className="h-64 w-full rounded-xl" />
      </>
    );
  }
  return <QuickMessageForm {...props} overview={overview.data} />;
}

function QuickMessageForm({ target, guard, onSent, overview }: FormProps & { overview: CommunicationsOverview | undefined }) {
  const whatsappReady = overview?.whatsappCampaignReady ?? true;
  const [initial] = React.useState(() => {
    const base = channelStates(overview?.channels, undefined, []);
    const wanted = target.only ? [target.only] : QUICK_START_CHANNELS;
    return targetToComposer(target, wanted.filter((c) => !base[c].disabledReason && (c !== 'WHATSAPP' || whatsappReady)));
  });
  const { state, actions, dirty, previewRequest, previewSettling } = useComposer(initial);
  const previewQuery = useAudiencePreview(previewRequest);
  // Never show or send with the numbers of a previously opened window.
  const preview = previewQuery.isPlaceholderData ? undefined : previewQuery.data;
  const states = React.useMemo(() => channelStates(overview?.channels, preview, state.channels), [overview, preview, state.channels]);
  const unavailable = React.useMemo(() => {
    const out: Partial<Record<Channel, DisabledReason>> = {};
    for (const s of Object.values(states)) if (s.disabledReason) out[s.channel] = s.disabledReason;
    return out;
  }, [states]);

  const flow = useSendFlow({ state, preview, unavailable, editing: null, onSaved: noop, allowNavigation: noop, markClean: noop, onSent });
  const sending = flow.busy !== null;
  React.useEffect(() => {
    guard.current = { dirty, sending };
    return () => {
      guard.current = { dirty: false, sending: false };
    };
  }, [guard, dirty, sending]);

  const one = target.kind === 'members' && target.members.length === 1 ? target.members[0]! : null;
  const total = preview?.total ?? 0;
  const channelPreview = (c: Channel) => preview?.channels.find((x) => x.channel === c);
  const nobodyReachable = !!preview && total > 0 && state.channels.every((c) => channelPreview(c)?.willReceive === 0);

  let blocker: string | null = null;
  if (state.channels.length === 0) blocker = 'Choose at least one channel.';
  else if (previewQuery.isError) blocker = "Recipients couldn't be counted. Try again.";
  else if (!preview || previewSettling) blocker = 'Counting recipients…';
  else if (total === 0) blocker = 'Nobody matches right now.';
  else if (preview.exceedsMax) blocker = `This is more than ${fmt(preview.maxRecipients)} members. Use the Send message page to narrow it.`;
  else if (nobodyReachable) blocker = 'Nobody can be reached on these channels. Choose another one.';
  else if (state.channels.some((c) => states[c].short || states[c].disabledReason)) blocker = 'Turn off the channels marked in red.';

  const names = recipientNames(target, preview?.sample.map((s) => s.name) ?? [], preview?.total);
  const heading = one ? `Message ${one.name}` : target.kind === 'members' ? `Message ${fmt(target.members.length)} members` : target.label;
  const skipped = target.kind === 'members' ? (target.skipped ?? 0) : 0;

  const whatsappBlocked =
    target.only !== 'WHATSAPP'
      ? null
      : states.WHATSAPP.disabledReason === 'disabled_tenant'
        ? 'WhatsApp is switched off for your gym. Turn it on under Gym settings > Business.'
        : states.WHATSAPP.disabledReason
          ? 'WhatsApp is not included in your plan.'
          : !whatsappReady
            ? 'The platform team has to connect an approved WhatsApp template for gym messages first.'
            : null;

  const channelNote = (c: Channel): string => {
    const s = states[c];
    const p = channelPreview(c);
    if (s.disabledReason) return DISABLED_REASON_COPY[s.disabledReason];
    if (c === 'WHATSAPP' && !whatsappReady) return 'Not ready yet';
    if (s.short) return `Over limit by ${fmt(s.shortBy)}`;
    if (!p) return '…';
    if (!one) return `Reaches ${fmt(p.willReceive)} of ${fmt(total)}`;
    if (p.willReceive > 0) return 'Can be sent';
    return p.optedOut > 0 ? 'Member opted out' : NO_CONTACT[c];
  };

  return (
    <>
      <DialogHeader className="pr-8 text-left">
        <DialogTitle className="leading-snug">{heading}</DialogTitle>
        <DialogDescription>
          {one ? 'Nothing is sent until you press Send.' : names ? `To ${names}.` : 'Finding the members…'}
          {skipped ? ` ${fmt(skipped)} inactive or deleted ${skipped === 1 ? 'member is' : 'members are'} left out.` : ''}
        </DialogDescription>
      </DialogHeader>

      {whatsappBlocked ? (
        <Banner tone="warning" title="WhatsApp can't be used right now">
          {whatsappBlocked} You can choose another channel below.
        </Banner>
      ) : null}

      <div id="step-channels">
        <p className="mb-2 text-[13px] font-semibold">Send by</p>
        <div role="group" aria-label="Channels" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {CHANNELS.map(({ channel, label, color }) => {
            const s = states[channel];
            const on = state.channels.includes(channel);
            const off = !!s.disabledReason || (channel === 'WHATSAPP' && !whatsappReady);
            const bad = on && (s.short || !!s.disabledReason);
            return (
              <button
                key={channel}
                type="button"
                aria-pressed={on}
                disabled={sending || (off && !on)}
                onClick={() => actions.toggleChannel(channel)}
                style={{ ['--c' as string]: color }}
                className={cn(
                  'flex min-h-14 items-center gap-2.5 rounded-xl border-[1.5px] bg-muted/40 px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-55',
                  bad ? 'border-destructive' : on ? 'border-[var(--c)] bg-[color-mix(in_srgb,var(--c)_10%,var(--card))]' : 'border-border',
                )}
              >
                <ChannelDot channel={channel} />
                <span className="min-w-0">
                  <b className="block text-[13px]">{label}</b>
                  <small className={cn('block text-[11.5px] leading-tight', bad ? 'font-bold text-destructive' : 'text-muted-foreground')}>{channelNote(channel)}</small>
                </span>
              </button>
            );
          })}
        </div>
        <FieldError id="ch-err">{flow.errors.channels}</FieldError>
        {state.channels.some((c) => QUIET_CHANNELS.includes(c)) ? (
          <p className="mt-2 text-xs text-muted-foreground">SMS and WhatsApp sent after 9 pm go out at 8 am.</p>
        ) : null}
      </div>

      <MessageStep bare state={state} onPatch={actions.patch} errors={flow.errors} smsSelected={state.channels.includes('SMS')} disabled={sending} />

      {previewQuery.isError ? (
        <Banner title="Couldn't count the recipients" action={{ label: 'Try again', onClick: () => void previewQuery.refetch(), busy: previewQuery.isFetching }} />
      ) : null}
      {flow.banner && flow.banner.kind !== 'confirmation' ? <SendErrorBanner error={flow.banner} onRetry={flow.retry} retrying={sending} /> : null}

      <div className="flex flex-col gap-2.5">
        <LoadingButton
          type="button"
          size="lg"
          className="min-h-12 w-full text-[15px] font-bold"
          loading={flow.busy === 'send'}
          loadingText="Sending…"
          disabled={sending || !!blocker}
          aria-describedby={blocker ? 'quick-blocker' : undefined}
          onClick={flow.send}
        >
          {one ? 'Send' : preview ? `Send to ${fmt(total)} ${total === 1 ? 'member' : 'members'}` : 'Send'}
        </LoadingButton>
        {blocker ? (
          <p id="quick-blocker" className="text-center text-xs text-muted-foreground">
            {blocker}
          </p>
        ) : null}
        {one ? (
          <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
            <Link href={`${COMMUNICATIONS_ROUTES.send}?${new URLSearchParams({ memberId: one.id, name: one.name, code: one.memberId }).toString()}`}>Schedule or save a draft on the full page</Link>
          </Button>
        ) : null}
      </div>

      <ConfirmLargeSendDialog
        open={!!flow.confirm}
        count={flow.confirm?.count ?? 0}
        threshold={flow.confirm?.threshold ?? 100}
        channels={state.channels}
        scheduled={false}
        loading={flow.busy === 'send'}
        onCancel={flow.cancelConfirm}
        onConfirm={flow.acceptConfirm}
      />
    </>
  );
}

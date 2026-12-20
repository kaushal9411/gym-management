'use client';

import * as React from 'react';
import { CalendarClock, Megaphone, RotateCcw, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';

import { cn } from '@/lib/utils';
import { CHANNEL_META, QUICK_STARTS, QUICK_START_CHANNELS, TEMPLATES, type QuickStart } from '../../constants';
import { useAudienceCount } from '../../hooks/use-communications';
import { cleanFilter, isStarterText, type ComposerState } from '../../lib/composer';
import type { Channel } from '../../types';
import type { ChannelState } from './channels-step';

const ICONS: Record<QuickStart['key'], LucideIcon> = { expiring: CalendarClock, expired: RotateCcw, offer: Megaphone };

/** One tap fills audience, text and every channel that can send right now; everything stays editable and nothing is sent. */
export function QuickStarts({
  state,
  states,
  whatsappReady,
  loading,
  onApply,
}: {
  state: ComposerState;
  states: Record<Channel, ChannelState>;
  whatsappReady: boolean;
  loading: boolean;
  onApply: (patch: Partial<ComposerState>) => void;
}) {
  const channels = QUICK_START_CHANNELS.filter((c) => !states[c].disabledReason && (c !== 'WHATSAPP' || whatsappReady));

  const apply = (q: QuickStart) => {
    const t = TEMPLATES.find((x) => x.key === q.templateKey)!;
    const keepText = !isStarterText(state);
    onApply({ mode: 'FILTERS', filter: { ...q.filter }, channels, ...(keepText ? {} : { templateKey: t.key, title: t.title ?? '', body: t.body ?? '' }) });
    if (keepText) toast.info('Members and channels are set. Your own text was kept.');
  };

  return (
    <section aria-labelledby="quick-start-title" className="rounded-2xl border bg-card p-4 sm:p-5">
      <h2 id="quick-start-title" className="text-[15px] font-bold">
        Quick start
      </h2>
      <p className="mt-0.5 text-[13px] text-muted-foreground">
        Pick one to fill in the members, the text and the channels ({channels.map((c) => CHANNEL_META[c].label).join(', ')}). Nothing is sent until you press Send.
      </p>
      <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
        {QUICK_STARTS.map((q) => (
          <QuickStartCard key={q.key} item={q} disabled={loading} active={state.mode === 'FILTERS' && JSON.stringify(cleanFilter(state.filter)) === JSON.stringify(cleanFilter(q.filter))} onClick={() => apply(q)} />
        ))}
      </div>
    </section>
  );
}

/** `active` left out = a plain button (dashboard shortcut) instead of a toggle. */
export function QuickStartCard({ item, active, disabled, disableEmpty, onClick }: { item: QuickStart; active?: boolean; disabled?: boolean; disableEmpty?: boolean; onClick: () => void }) {
  const Icon = ICONS[item.key];
  const { data, isError } = useAudienceCount(item.filter);
  const count = data ? `${data.total.toLocaleString('en-IN')} ${data.total === 1 ? 'member' : 'members'}` : isError ? 'Count unavailable' : 'Counting…';
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled || (disableEmpty && data?.total === 0)}
      onClick={onClick}
      className={cn(
        'flex min-h-11 items-start gap-3 rounded-xl border-[1.5px] p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-60',
        active ? 'border-primary bg-primary/10' : 'border-border bg-muted/40 hover:bg-accent',
      )}
    >
      <Icon className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0">
        <b className="block text-[13.5px]">{item.label}</b>
        <span className="block text-xs text-muted-foreground">{item.hint}</span>
        <span className="mt-1 block text-xs font-semibold tabular-nums">{count}</span>
      </span>
    </button>
  );
}

'use client';

import * as React from 'react';
import { Pencil } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { TonePill } from '@/features/communications/components/common';
import { useTenant } from '@/features/tenant/tenant-provider';
import type { WhatsAppTemplateItem } from '../types';
import { PlaceholderText } from './template-parts';

/** What is in use today, plus the state of a change request if there is one. */
export function WhatsAppStatusPills({ item }: { item: WhatsAppTemplateItem }) {
  const { platformName } = useTenant();
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {item.currentSource === 'GYM' ? <TonePill tone="success">Your template</TonePill> : null}
      {item.currentSource === 'PLATFORM' ? <TonePill tone="muted">{platformName} default</TonePill> : null}
      {item.currentSource === 'NONE' ? <TonePill tone="muted">Not available yet</TonePill> : null}
      {item.request?.status === 'PENDING' ? (
        <TonePill tone="warning" className="text-foreground">
          Waiting for approval
        </TonePill>
      ) : null}
      {item.request?.status === 'REJECTED' ? <TonePill tone="destructive">Rejected</TonePill> : null}
    </span>
  );
}

export function WhatsAppTemplateCard({ item, onEdit }: { item: WhatsAppTemplateItem; onEdit: () => void }) {
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-[20px] border bg-card p-4 shadow-xs">
      <div className="space-y-1.5">
        <h3 className="text-[15px] font-extrabold leading-tight">{item.label}</h3>
        <WhatsAppStatusPills item={item} />
      </div>
      <div className="space-y-1 rounded-xl bg-muted/60 p-3">
        <p className="text-[11px] font-bold text-muted-foreground">{item.currentText ? 'Sent today' : 'Default message'}</p>
        <PlaceholderText text={item.currentText ?? item.defaultText} className="whitespace-pre-wrap break-words text-xs leading-relaxed" />
        {item.currentText ? null : (
          <p className="pt-1 text-[11px] leading-relaxed text-muted-foreground">
            {item.currentSource === 'NONE' ? 'Not sent on WhatsApp yet. It starts once this template is approved.' : 'The message sent today may be worded a little differently.'}
          </p>
        )}
      </div>
      {item.request?.status === 'REJECTED' ? (
        <p className="break-words text-[13px] text-destructive">
          <span className="font-bold">Why it was rejected:</span> {item.request.reviewNote || 'No reason was given.'}
        </p>
      ) : null}
      <Button type="button" size="sm" variant="outline" className="mt-auto self-end" aria-label={`Edit WhatsApp text for ${item.label}`} onClick={onEdit}>
        <Pencil aria-hidden /> Edit
      </Button>
    </article>
  );
}

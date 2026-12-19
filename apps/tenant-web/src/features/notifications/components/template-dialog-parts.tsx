'use client';

import * as React from 'react';
import { Plus, RotateCcw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { LoadingButton } from '@/components/ui/loading-button';
import { cn } from '@/lib/utils';
import { placeholder } from '../lib/template-text';
import { PlaceholderText } from './template-parts';

export const TEXTAREA_CLASS =
  'w-full resize-y rounded-lg border border-input bg-background px-3.5 py-2 text-sm shadow-xs outline-none transition-all duration-150 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 aria-invalid:border-destructive';

/** Gradient-header dialog shared by the email/app and WhatsApp template editors. */
export function TemplateDialogShell({
  open,
  onClose,
  eyebrow,
  title,
  description,
  wide,
  children,
}: {
  open: boolean;
  onClose: () => void;
  eyebrow: string;
  title?: string;
  description: React.ReactNode;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className={cn(
          'block max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-3xl p-0 [&>button:last-child]:right-5 [&>button:last-child]:top-5 [&>button:last-child]:z-10 [&>button:last-child]:bg-white/20 [&>button:last-child]:text-white [&>button:last-child]:opacity-100 [&>button:last-child]:hover:bg-white/30',
          wide ? 'max-w-3xl' : 'max-w-lg',
        )}
      >
        <div className="px-5 py-[22px] text-white sm:px-6" style={{ backgroundImage: 'linear-gradient(115deg, #4338ca, #7c3aed 62%, #c026d3)' }}>
          <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-white/80">{eyebrow}</p>
          <DialogTitle className="mt-1 pr-10 text-[22px] font-extrabold">{title}</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-white/85">{description}</DialogDescription>
        </div>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** Buttons that add `{{name}}` where the cursor is. `required` names are marked. */
export function VariableChips({ names, required = [], onInsert }: { names: string[]; required?: string[]; onInsert: (token: string) => void }) {
  const labelId = React.useId();
  if (!names.length) return null;
  return (
    <div className="space-y-1.5">
      <p id={labelId} className="text-xs text-muted-foreground">
        Tap to add a detail. It is filled in for each person.{required.length ? ' Details marked * must stay in the message.' : ''}
      </p>
      <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-1.5">
        {names.map((name) => {
          const must = required.includes(name);
          return (
            <button
              key={name}
              type="button"
              aria-label={`Add ${placeholder(name)}${must ? ', required' : ''}`}
              onClick={() => onInsert(placeholder(name))}
              className="inline-flex min-h-9 max-w-full items-center gap-1 rounded-full border bg-muted/50 px-2.5 font-mono text-xs font-semibold transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{placeholder(name)}</span>
              {must ? (
                <span className="text-destructive" aria-hidden>
                  *
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** "Use default" button that asks once, in place, before dropping the gym's own text. */
export function ResetToDefault({
  platformName,
  defaultTitle,
  defaultText,
  note,
  loading,
  disabled,
  onConfirm,
}: {
  platformName: string;
  defaultTitle?: string;
  defaultText: string;
  note: string;
  loading: boolean;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = React.useState(false);
  if (!asking) {
    return (
      <Button type="button" variant="outline" className="w-full" disabled={disabled} onClick={() => setAsking(true)}>
        <RotateCcw aria-hidden /> Use {platformName} default
      </Button>
    );
  }
  return (
    <div role="group" aria-label={`Use ${platformName} default`} className="space-y-3 rounded-xl border bg-muted/40 p-3.5">
      <div className="space-y-1">
        <p className="text-sm font-bold">Replace your text with the {platformName} default?</p>
        <p className="text-[13px] text-muted-foreground">{note}</p>
      </div>
      <div className="space-y-1 rounded-lg border bg-card p-3">
        {defaultTitle ? <PlaceholderText text={defaultTitle} className="break-words text-[13px] font-bold" /> : null}
        <PlaceholderText text={defaultText} className="whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground" />
      </div>
      <div className="flex flex-wrap gap-2">
        <LoadingButton type="button" size="sm" loading={loading} loadingText="Changing…" disabled={disabled} onClick={onConfirm}>
          Yes, use default
        </LoadingButton>
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => setAsking(false)}>
          Keep my text
        </Button>
      </div>
    </div>
  );
}

'use client';

import * as React from 'react';
import { useQueryClient, type Mutation } from '@tanstack/react-query';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { LoadingButton } from '@/components/ui/loading-button';
import type { ReceiptExit } from '@/components/ui/receipt-shell';

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  /** Shown when it worked. Destructive actions shred by default; pass `stamp` when nothing is really removed (e.g. suspend). */
  successExit?: Exclude<ReceiptExit, 'none'>;
}

/** Resolves once every mutation is finished. An offline (paused) one counts as not done, so the popup is never stuck open. */
function settled(cache: ReturnType<ReturnType<typeof useQueryClient>['getMutationCache']>, mutations: Mutation[]): Promise<boolean> {
  return new Promise((resolve) => {
    let stop = () => {};
    const check = () => {
      if (mutations.some((m) => m.state.status === 'pending' && !m.state.isPaused)) return false;
      stop();
      resolve(mutations.every((m) => m.state.status === 'success'));
      return true;
    };
    if (!check()) stop = cache.subscribe(check);
  });
}

/**
 * Generic reusable "are you sure?" dialog — for destructive/bulk actions across every list/detail page.
 *
 * Many callers close it in `onConfirm` without waiting for the API. It stays up (button loading) until the mutation that
 * `onConfirm` started has finished, so the shredder or stamp only ever plays for something that really happened; a failed
 * one just closes, or stays open when the caller keeps it open.
 */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { open, onOpenChange, onConfirm, loading } = props;
  const queryClient = useQueryClient();
  const [phase, setPhase] = React.useState<'idle' | 'working' | 'done'>('idle');
  const [exitAs, setExitAs] = React.useState<ReceiptExit>('none');
  const lastOpen = React.useRef(props);
  const run = React.useRef(0);

  // Callers clear their target when they close; keep the last open text while the API call finishes.
  React.useLayoutEffect(() => {
    if (open) lastOpen.current = props;
  });
  if (!open && phase === 'done') setPhase('idle');

  const { title, description, confirmLabel = 'Confirm', cancelLabel = 'Cancel', destructive, successExit } = open ? props : lastOpen.current;
  const busy = loading || phase === 'working';

  const dismiss = () => {
    run.current += 1;
    setExitAs('none');
    setPhase('idle');
    onOpenChange(false);
  };

  const confirm = async () => {
    const cache = queryClient.getMutationCache();
    const before = new Set(cache.getAll());
    setExitAs('none');
    onConfirm();
    const started = cache.getAll().filter((mutation) => !before.has(mutation));
    if (started.length === 0) return;
    run.current += 1;
    const thisRun = run.current;
    setPhase('working');
    const worked = await settled(cache, started);
    if (thisRun !== run.current) return;
    setExitAs(worked ? (successExit ?? (destructive ? 'shred' : 'stamp')) : 'none');
    setPhase(worked ? 'done' : 'idle');
  };

  return (
    <Dialog open={phase === 'working' || (open && phase !== 'done')} onOpenChange={(next) => !next && dismiss()}>
      <DialogContent exitAs={exitAs}>
        <DialogHeader className="pr-8 text-left">
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {description ? <DialogDescription className="leading-relaxed">{description}</DialogDescription> : null}
        <div className="flex gap-2.5 border-t-2 border-dashed pt-4 [&>button]:h-auto [&>button]:min-h-11 [&>button]:flex-1 [&>button]:whitespace-normal">
          <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>
            {cancelLabel}
          </Button>
          <LoadingButton type="button" variant={destructive ? 'destructive' : 'default'} loading={busy} loadingText="Please wait…" onClick={() => void confirm()}>
            {confirmLabel}
          </LoadingButton>
        </div>
      </DialogContent>
    </Dialog>
  );
}

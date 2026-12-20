'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { cn } from '@/lib/utils';

/**
 * The shared look of every popup: a till slot that prints the popup out as a receipt (styles and movement: `app/receipt.css`).
 * `Dialog` and `Drawer` both render this inside their Radix `Content`; pages never use it directly.
 *
 * How it leaves says what happened: cancelled = pulled back into the slot, worked = stamped, deleted = shredded.
 */
export type ReceiptExit = 'none' | 'stamp' | 'shred';

/** False from the moment the owner closes the popup, while the closing animation still runs. */
export const ReceiptOpenContext = React.createContext(true);

const STRIPS = 13;
/** A close this soon after a click or key press is the person closing the popup, not a save finishing. */
const BY_HAND_MS = 60;
const JUST_SAVED_MS = 1500;

const SIZE = /^(?:[\w-]+:)*(?:(?:min-|max-)?w-)/;
const ROUNDED = /^(?:[\w-]+:)*rounded(?:-|$)/;

/** Callers style one element, but the paper sits inside the slot's frame: widths go to the frame, the rest to the paper. */
export function splitReceiptClasses(className: string | undefined): { frame: string; paper: string } {
  const tokens = (className ?? '').split(/\s+/).filter((token) => token && !ROUNDED.test(token));
  return {
    frame: tokens.filter((token) => SIZE.test(token)).join(' '),
    paper: tokens.filter((token) => !SIZE.test(token)).join(' '),
  };
}

function clearExit(root: HTMLElement, overlay: HTMLElement | null) {
  delete root.dataset.exit;
  if (overlay) delete overlay.dataset.exit;
  root.querySelectorAll('.receipt-strip, .receipt-stamp').forEach((node) => node.remove());
  root.querySelector<HTMLElement>('.receipt-feed')!.style.visibility = '';
}

function playExit(root: HTMLElement, overlay: HTMLElement | null, exit: ReceiptExit, stampLabel: string) {
  if (exit === 'none' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cut = root.querySelector<HTMLElement>('.receipt-cut')!;
  const feed = root.querySelector<HTMLElement>('.receipt-feed')!;
  root.dataset.exit = exit;
  if (overlay) overlay.dataset.exit = exit;

  if (exit === 'stamp') {
    const stamp = document.createElement('div');
    stamp.className = 'receipt-stamp';
    stamp.ariaHidden = 'true';
    stamp.textContent = stampLabel;
    cut.append(stamp);
    return;
  }

  const height = feed.offsetHeight;
  for (let i = 0; i < STRIPS; i += 1) {
    const strip = document.createElement('div');
    const spread = ((i * 37) % 11) / 11;
    strip.className = 'receipt-strip';
    strip.ariaHidden = 'true';
    strip.inert = true;
    strip.style.clipPath = `inset(0 ${100 - ((i + 1) * 100) / STRIPS}% 0 ${(i * 100) / STRIPS}%)`;
    strip.style.transformOrigin = `${((i + 0.5) * 100) / STRIPS}% 50%`;
    const vars = {
      time: `${620 + spread * 240}ms`,
      wait: `${spread * 80}ms`,
      slip: `${14 + spread * 16}px`,
      x: `${(i - STRIPS / 2) * 7}px`,
      y: `${height * 0.9 + spread * 160}px`,
      turn: `${(spread - 0.5) * 26}deg`,
    };
    for (const [name, value] of Object.entries(vars)) strip.style.setProperty(`--strip-${name}`, value);
    const copy = feed.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    strip.append(copy);
    cut.append(strip);
  }
  feed.style.visibility = 'hidden';
}

interface ReceiptShellProps {
  overlayRef: React.RefObject<HTMLDivElement | null>;
  paperClassName: string;
  /** Leave out to stamp automatically when a popup closes itself because its save just succeeded. */
  exitAs?: ReceiptExit;
  stampLabel?: string;
  children: React.ReactNode;
}

/** Mounts and unmounts together with the Radix `Content` around it, which keeps it alive until the closing animation ends. */
export function ReceiptShell({ overlayRef, paperClassName, exitAs, stampLabel = 'Done', children }: ReceiptShellProps) {
  const queryClient = useQueryClient();
  const cutRef = React.useRef<HTMLDivElement>(null);
  const latest = React.useRef({ exitAs, stampLabel });
  // Many pages clear the popup's content as they close it; keep printing the last open content so the paper never leaves blank.
  const open = React.useContext(ReceiptOpenContext);
  const lastChildren = React.useRef(children);
  // Layout effect: this has to be current before the observer below hears about the same commit.
  React.useLayoutEffect(() => {
    latest.current = { exitAs, stampLabel };
    if (open) lastChildren.current = children;
  });

  React.useEffect(() => {
    const root = cutRef.current?.parentElement;
    if (!root) return;
    let touchedAt = -Infinity;
    let savedAt = -Infinity;
    const touched = () => {
      touchedAt = performance.now();
    };
    document.addEventListener('click', touched, true);
    document.addEventListener('keydown', touched, true);
    const unsubscribe = queryClient.getMutationCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'success') savedAt = performance.now();
    });
    const observer = new MutationObserver(() => {
      if (root.dataset.state !== 'closed') return clearExit(root, overlayRef.current);
      const now = performance.now();
      const saved = now - touchedAt > BY_HAND_MS && now - savedAt < JUST_SAVED_MS;
      playExit(root, overlayRef.current, latest.current.exitAs ?? (saved ? 'stamp' : 'none'), latest.current.stampLabel);
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-state'] });
    return () => {
      document.removeEventListener('click', touched, true);
      document.removeEventListener('keydown', touched, true);
      unsubscribe();
      observer.disconnect();
    };
  }, [overlayRef, queryClient]);

  return (
    <>
      <div className="receipt-slot" aria-hidden />
      <div ref={cutRef} className="receipt-cut">
        <div className="receipt-feed">
          <div className={cn('receipt-paper relative min-h-0 min-w-0 bg-card', paperClassName)}>{open ? children : lastChildren.current}</div>
          <div className="receipt-torn" aria-hidden />
        </div>
      </div>
    </>
  );
}

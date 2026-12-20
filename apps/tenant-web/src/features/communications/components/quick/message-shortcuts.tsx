'use client';

import * as React from 'react';

import { QUICK_STARTS } from '../../constants';
import { useCanMessage } from '../../hooks/use-can-message';
import type { QuickTarget } from '../../lib/quick-target';
import { QuickStartCard } from '../send/quick-starts';
import { QuickMessageDialog } from './quick-message-dialog';

/** Dashboard strip: the three messages gyms send most, with live counts for the branch in view. Renders (and asks) nothing without access. */
export function MessageShortcuts({ branchId }: { branchId?: string }) {
  return useCanMessage() ? <Shortcuts branchId={branchId} /> : null;
}

function Shortcuts({ branchId }: { branchId?: string }) {
  const [target, setTarget] = React.useState<QuickTarget | null>(null);
  return (
    <section aria-labelledby="message-shortcuts-title" className="rounded-2xl border bg-card p-4 shadow-xs sm:p-5">
      <h2 id="message-shortcuts-title" className="text-base font-semibold tracking-tight">
        Message members
      </h2>
      <p className="mt-0.5 text-[13px] text-muted-foreground">WhatsApp, email and app notification from one place. You check the text before it goes.</p>
      <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
        {QUICK_STARTS.map((q) => {
          const item = branchId ? { ...q, filter: { ...q.filter, branchIds: [branchId] } } : q;
          return (
            <QuickStartCard
              key={q.key}
              item={item}
              disableEmpty
              onClick={() => setTarget({ kind: 'filter', label: q.label, filter: item.filter, templateKey: q.templateKey })}
            />
          );
        })}
      </div>
      <QuickMessageDialog target={target} onClose={() => setTarget(null)} />
    </section>
  );
}

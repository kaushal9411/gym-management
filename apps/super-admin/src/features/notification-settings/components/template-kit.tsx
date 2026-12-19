'use client';

/** Small pieces shared by the email, WhatsApp and gym-request screens. */
import * as React from 'react';

import { Chip, type ChipTone } from '@/features/dashboard/components/ui';
import { CopyButton } from '@/features/payments/components/pay-kit';
import type { WhatsAppTemplateCategory, WhatsAppTemplateParam } from '../types';

const CATEGORY: Record<WhatsAppTemplateCategory, { label: string; tone: ChipTone }> = {
  UTILITY: { label: 'Utility', tone: 'blue' },
  MARKETING: { label: 'Marketing', tone: 'violet' },
  AUTHENTICATION: { label: 'Authentication', tone: 'amber' },
};

export function CategoryChip({ category }: { category: WhatsAppTemplateCategory }) {
  return <Chip tone={CATEGORY[category]?.tone ?? 'slate'}>{CATEGORY[category]?.label ?? category}</Chip>;
}

export function FormError({ id, children }: { id?: string; children: React.ReactNode }) {
  return children ? <p id={id} role="alert" className="break-words text-xs text-destructive">{children}</p> : null;
}

/** Message text in a quiet box; keeps line breaks. */
export function TextBox({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className="whitespace-pre-wrap break-words rounded-lg border bg-muted/30 px-3 py-2 text-[13px]">{children}</p>
    </div>
  );
}

/** Puts `{{name}}` at the cursor (or at the end if the field was never clicked) and leaves the cursor after it. */
export function insertVariable(el: HTMLInputElement | HTMLTextAreaElement | null, value: string, name: string, touched: boolean, onChange: (next: string) => void) {
  const start = touched && el ? (el.selectionStart ?? value.length) : value.length;
  const end = touched && el ? (el.selectionEnd ?? start) : value.length;
  const text = `{{${name}}}`;
  onChange(value.slice(0, start) + text + value.slice(end));
  window.requestAnimationFrame(() => {
    el?.focus();
    el?.setSelectionRange(start + text.length, start + text.length);
  });
}

export function VariableButtons({ names, onInsert, disabled }: { names: string[]; onInsert: (name: string) => void; disabled?: boolean }) {
  if (names.length === 0) return <p className="text-xs text-muted-foreground">This message has no variables.</p>;
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-muted-foreground">Click a variable to add it where your cursor is:</p>
      <div className="flex flex-wrap gap-1.5">
        {names.map((n) => (
          <button
            key={n} type="button" disabled={disabled} aria-label={`Insert {{${n}}}`} onClick={() => onInsert(n)}
            className="rounded-md border bg-muted/40 px-2 py-1 font-mono text-[11px] outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          >
            {`{{${n}}}`}
          </button>
        ))}
      </div>
    </div>
  );
}

/** "{{1}} = memberName", with the sample value to type in Meta. */
function ParamList({ params }: { params: WhatsAppTemplateParam[] }) {
  if (params.length === 0) return <p className="text-xs text-muted-foreground">No variables in this message.</p>;
  return (
    <ul className="space-y-1 text-xs">
      {params.map((p) => (
        <li key={p.index} className="flex flex-wrap items-center gap-x-1.5">
          <span className="font-mono">{`{{${p.index}}} = ${p.name}`}</span>
          {p.sample ? <><span className="min-w-0 break-words text-muted-foreground">sample: {p.sample}</span><CopyButton value={p.sample} label={`sample for {{${p.index}}}`} /></> : null}
        </li>
      ))}
    </ul>
  );
}

/** Everything needed to create the template in Meta: name, category, numbered text and sample values. */
export function MetaDetails({ templateName, category, metaBody, params, what, logoHeader }: {
  templateName: string;
  category: WhatsAppTemplateCategory;
  /** '' = no text to copy (Meta writes login codes itself; older rows have no saved text). */
  metaBody: string;
  params: WhatsAppTemplateParam[];
  /** Message name, for the copy buttons' labels. */
  what: string;
  /** The template needs an image header for the gym's logo. */
  logoHeader: boolean;
}) {
  return (
    <div className="min-w-0 space-y-3 rounded-lg border border-dashed p-3">
      <p className="text-[13px] font-semibold">What to enter in Meta</p>
      <dl className="flex flex-wrap gap-x-6 gap-y-2 text-[13px]">
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Template name</dt>
          <dd className="flex items-center gap-1">
            <span className="min-w-0 break-all font-mono text-xs">{templateName || '-'}</span>
            {templateName ? <CopyButton value={templateName} label={`template name for ${what}`} /> : null}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Category to choose</dt>
          <dd><CategoryChip category={category} /></dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Header</dt>
          <dd>{logoHeader ? 'Image (gym logo)' : 'None'}</dd>
        </div>
      </dl>
      {logoHeader ? (
        <p className="text-xs text-muted-foreground">In Meta choose Header &gt; Media &gt; Image and upload any logo as the sample. Each gym&apos;s own logo is sent in its place.</p>
      ) : null}
      {metaBody ? (
        <>
          <TextBox label="Body text">{metaBody}</TextBox>
          <CopyButton value={metaBody} label={`text for Meta: ${what}`} showText="Copy text for Meta" />
        </>
      ) : category === 'AUTHENTICATION' ? (
        <p className="text-xs text-muted-foreground">Meta writes the text of login code messages itself. Choose &quot;One-time passcode&quot; and the &quot;Copy code&quot; button. The code is the only variable.</p>
      ) : null}
      <div className="space-y-1">
        <p className="text-xs font-semibold text-muted-foreground">Variables and sample values</p>
        <ParamList params={params} />
      </div>
    </div>
  );
}

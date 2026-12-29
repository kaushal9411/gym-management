'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs creating an invoice (API: finance:payment-create). Without it, show access denied instead of an empty page. */
export default function InvoicesNewLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="finance:payment-create">{children}</RequirePermission>;
}

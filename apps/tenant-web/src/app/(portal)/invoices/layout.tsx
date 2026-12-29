'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs member invoices (API: finance:invoice-view). Without it, show access denied instead of an empty page. */
export default function InvoicesLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="finance:invoice-view">{children}</RequirePermission>;
}

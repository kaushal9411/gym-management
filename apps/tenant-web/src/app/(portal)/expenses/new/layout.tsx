'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs adding an expense (API: finance:expense-manage). Without it, show access denied instead of an empty page. */
export default function ExpensesNewLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="finance:expense-manage">{children}</RequirePermission>;
}

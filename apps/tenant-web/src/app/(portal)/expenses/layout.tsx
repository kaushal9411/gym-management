'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs expenses (API: finance:view). Without it, show access denied instead of an empty page. */
export default function ExpensesLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="finance:view">{children}</RequirePermission>;
}

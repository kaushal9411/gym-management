'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs reports (API: reports:view). Without it, show access denied instead of an empty page. */
export default function ReportsLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="reports:view">{children}</RequirePermission>;
}

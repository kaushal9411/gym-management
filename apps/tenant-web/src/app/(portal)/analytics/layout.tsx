'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs analytics (API: analytics:view). Without it, show access denied instead of an empty page. */
export default function AnalyticsLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="analytics:view">{children}</RequirePermission>;
}

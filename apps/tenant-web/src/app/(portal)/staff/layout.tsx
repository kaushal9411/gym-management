'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs staff profiles (API: staff:view). Without it, show access denied instead of an empty page. */
export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="staff:view">{children}</RequirePermission>;
}

'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs adding staff (API: staff:create). Without it, show access denied instead of an empty page. */
export default function StaffNewLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="staff:create">{children}</RequirePermission>;
}

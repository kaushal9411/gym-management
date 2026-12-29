'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs the plan catalog (API: memberships:view). Without it, show access denied instead of an empty page. */
export default function MembershipsLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="memberships:view">{children}</RequirePermission>;
}

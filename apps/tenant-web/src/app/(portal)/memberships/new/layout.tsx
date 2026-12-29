'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs creating a plan (API: memberships:create). Without it, show access denied instead of an empty page. */
export default function MembershipsNewLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="memberships:create">{children}</RequirePermission>;
}

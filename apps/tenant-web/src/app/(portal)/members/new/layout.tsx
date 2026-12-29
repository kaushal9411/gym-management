'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs adding a member (API: members:create). Without it, show access denied instead of an empty page. */
export default function MembersNewLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="members:create">{children}</RequirePermission>;
}

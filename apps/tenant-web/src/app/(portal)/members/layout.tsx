'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs the member list and profiles (API: members:view). Without it, show access denied instead of an empty page. */
export default function MembersLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="members:view">{children}</RequirePermission>;
}

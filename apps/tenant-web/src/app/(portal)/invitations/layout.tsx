'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs invitations (API: users:invite). Without it, show access denied instead of an empty page. */
export default function InvitationsLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="users:invite">{children}</RequirePermission>;
}

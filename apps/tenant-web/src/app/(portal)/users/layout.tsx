'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs staff accounts (API: users:read). Without it, show access denied instead of an empty page. */
export default function UsersLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="users:read">{children}</RequirePermission>;
}

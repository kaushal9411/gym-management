'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs creating a staff account (API: users:manage). Without it, show access denied instead of an empty page. */
export default function UsersNewLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="users:manage">{children}</RequirePermission>;
}

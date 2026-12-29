'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs roles (API: roles:read). Without it, show access denied instead of an empty page. */
export default function RolesLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="roles:read">{children}</RequirePermission>;
}

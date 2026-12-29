'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs the permission catalog (API: permissions:read). Without it, show access denied instead of an empty page. */
export default function PermissionsLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="permissions:read">{children}</RequirePermission>;
}

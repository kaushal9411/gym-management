'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs creating a custom role (API: roles:manage-custom). Without it, show access denied instead of an empty page. */
export default function RolesNewLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="roles:manage-custom">{children}</RequirePermission>;
}

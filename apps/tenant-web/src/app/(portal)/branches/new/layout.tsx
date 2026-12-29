'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs adding a branch (API: branches:create). Without it, show access denied instead of an empty page. */
export default function BranchesNewLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="branches:create">{children}</RequirePermission>;
}

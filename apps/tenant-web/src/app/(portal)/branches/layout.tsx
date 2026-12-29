'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs branches (API: branches:view). Without it, show access denied instead of an empty page. */
export default function BranchesLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="branches:view">{children}</RequirePermission>;
}

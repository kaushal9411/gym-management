'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs creating a class (API: classes:create). Without it, show access denied instead of an empty page. */
export default function ClassesNewLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="classes:create">{children}</RequirePermission>;
}

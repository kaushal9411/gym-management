'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs attendance (API: attendance:view). Without it, show access denied instead of an empty page. */
export default function AttendanceLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="attendance:view">{children}</RequirePermission>;
}

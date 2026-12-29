'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs checking members in (API: attendance:checkin). Without it, show access denied instead of an empty page. */
export default function AttendanceCheckInLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="attendance:checkin">{children}</RequirePermission>;
}

'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs attendance devices (API: attendance-devices:manage). Without it, show access denied instead of an empty page. */
export default function AttendanceDevicesLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="attendance-devices:manage">{children}</RequirePermission>;
}

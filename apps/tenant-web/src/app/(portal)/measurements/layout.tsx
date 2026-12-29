'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs body measurements (API: measurements:view). Without it, show access denied instead of an empty page. */
export default function MeasurementsLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="measurements:view">{children}</RequirePermission>;
}

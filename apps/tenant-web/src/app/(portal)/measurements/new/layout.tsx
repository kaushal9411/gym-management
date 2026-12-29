'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs recording a measurement (API: measurements:create). Without it, show access denied instead of an empty page. */
export default function MeasurementsNewLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="measurements:create">{children}</RequirePermission>;
}

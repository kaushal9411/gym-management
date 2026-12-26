'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Every /billing page reads the gym's FitCloud subscription (API: billing:read). Without it, show access denied instead of an error box. */
export default function BillingLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="billing:read">{children}</RequirePermission>;
}

'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs gym settings (API: settings:read). Without it, show access denied instead of an empty page. */
export default function GymSettingsLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="settings:read">{children}</RequirePermission>;
}

'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs announcements (API: announcements:view). Without it, show access denied instead of an empty page. */
export default function AnnouncementsLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="announcements:view">{children}</RequirePermission>;
}

'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs diet plans and foods (API: diets:view). Without it, show access denied instead of an empty page. */
export default function DietPlansLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="diets:view">{children}</RequirePermission>;
}

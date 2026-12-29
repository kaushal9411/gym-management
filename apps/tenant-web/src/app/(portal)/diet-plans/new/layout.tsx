'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs creating a diet plan (API: diets:create). Without it, show access denied instead of an empty page. */
export default function DietPlansNewLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="diets:create">{children}</RequirePermission>;
}

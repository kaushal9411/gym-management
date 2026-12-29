'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs creating a workout plan (API: workouts:create). Without it, show access denied instead of an empty page. */
export default function WorkoutPlansNewLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="workouts:create">{children}</RequirePermission>;
}

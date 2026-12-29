'use client';

import { RequirePermission } from '@/features/auth/guards/require-permission';

/** Typed straight into the address bar, this page still needs workout plans and exercises (API: workouts:view). Without it, show access denied instead of an empty page. */
export default function WorkoutPlansLayout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="workouts:view">{children}</RequirePermission>;
}

'use client';

import { usePermissions } from '@/features/auth/hooks/use-permissions';
import { useFeatureEnabled } from '@/features/tenant/use-feature-flag';
import { COMMUNICATIONS_PERMISSIONS } from '../constants';

/** Whether this user may message members at all (module on + `notifications:send`). */
export function useCanMessage(): boolean {
  const { hasPermission } = usePermissions();
  return useFeatureEnabled('notifications') && hasPermission(COMMUNICATIONS_PERMISSIONS.send);
}

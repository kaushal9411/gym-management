'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';

import { usePermissions } from '../hooks/use-permissions';
import { AUTH_ROUTES } from '../constants';

/** PBAC gate — renders children only if the current user holds `permission` (or, for a list, any one of them). */
export function RequirePermission({ permission, children }: { permission: string | string[]; children: React.ReactNode }) {
  const router = useRouter();
  const { hasPermission, hasAnyPermission } = usePermissions();
  const allowed = Array.isArray(permission) ? hasAnyPermission(permission) : hasPermission(permission);

  React.useEffect(() => {
    if (!allowed) router.replace(AUTH_ROUTES.accessDenied);
  }, [allowed, router]);

  if (!allowed) return null;
  return <>{children}</>;
}

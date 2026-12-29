'use client';

import { useQuery } from '@tanstack/react-query';

import { gymSettingsService } from '@/features/gym-settings/services/gym-settings.service';
import type { BusinessSettings } from '@/features/gym-settings/types';
import { useTenant } from '@/features/tenant/tenant-provider';

/**
 * The gym's own configured currency symbol (Settings → Regional & Display →
 * `TenantSettings.currencySymbol`) — NOT the platform's own SaaS-billing
 * currency (see `features/billing/`, a separate concern).
 *
 * Read from the public tenant resolve (`tenant.currencySymbol`), which every
 * role has, so receptionists and trainers no longer hit the settings
 * endpoint they are not allowed to read (it used to 403 and fall back to ₹).
 * The business-settings query is only *watched* here, never fetched
 * (`enabled: false`): when an owner saves a new symbol on the settings page,
 * that page's refetch updates it everywhere straight away, before the next
 * full page load picks up the new tenant resolve. ₹ is the last fallback.
 */
export function useCurrencySymbol(): string {
  const tenant = useTenant();
  const { data } = useQuery<BusinessSettings>({
    queryKey: ['gym-settings', 'business'],
    queryFn: () => gymSettingsService.getBusinessSettings(),
    enabled: false,
  });
  return data?.currencySymbol ?? tenant.currencySymbol ?? '₹';
}

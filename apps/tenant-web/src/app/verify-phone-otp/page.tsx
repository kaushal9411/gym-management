import type { Metadata } from 'next';

import { PhoneOtpForm } from '@/features/auth/components/forms/phone-otp-form';
import { MaintenanceGate } from '@/features/auth/components/status/maintenance-gate';

export const metadata: Metadata = { title: 'Verify code' };

interface VerifyPhoneOtpPageProps {
  searchParams: Promise<{ phone?: string }>;
}

/**
 * Own top-level segment (not under `(auth)`) — `PhoneOtpForm` renders a
 * complete, self-contained page shell (neon background/header/footer), same
 * reason `/login` and `/register` already live outside `(auth)`: nesting it
 * inside the shared `(auth)/layout.tsx` would leave that layout's own
 * background/chrome still mounted underneath, just visually covered.
 */
export default async function VerifyPhoneOtpPage({ searchParams }: VerifyPhoneOtpPageProps) {
  const { phone = '' } = await searchParams;
  return (
    <MaintenanceGate>
      <PhoneOtpForm phone={phone} />
    </MaintenanceGate>
  );
}

import { Suspense } from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import { NotificationSettingsPage } from '@/features/notification-settings/components/notification-settings-page';

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-[14px]" />}>
      <NotificationSettingsPage />
    </Suspense>
  );
}

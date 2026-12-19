'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { notificationService } from '../services/notification.service';
import type { WhatsAppTemplateItem, WhatsAppTemplateList } from '../types';

const KEY = ['notifications', 'whatsapp-templates'] as const;

/** Call only from UI that is already behind `notifications:manage` (the API 403s otherwise). */
export function useWhatsAppTemplates() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => notificationService.listWhatsAppTemplates(),
  });
}

function useApplyWhatsAppItem() {
  const queryClient = useQueryClient();
  return (saved: WhatsAppTemplateItem) => {
    queryClient.setQueryData<WhatsAppTemplateList>(KEY, (data) => data && { ...data, items: data.items.map((i) => (i.eventKey === saved.eventKey ? saved : i)) });
    void queryClient.invalidateQueries({ queryKey: KEY });
    // Campaigns and automations send through the same WhatsApp templates.
    void queryClient.invalidateQueries({ queryKey: ['communications'] });
  };
}

export function useSubmitWhatsAppTemplate() {
  const apply = useApplyWhatsAppItem();
  return useMutation({
    mutationFn: ({ eventKey, bodyText }: { eventKey: string; bodyText: string }) => notificationService.submitWhatsAppTemplate(eventKey, bodyText),
    onSuccess: apply,
  });
}

export function useCancelWhatsAppRequest() {
  const apply = useApplyWhatsAppItem();
  return useMutation({ mutationFn: (eventKey: string) => notificationService.cancelWhatsAppRequest(eventKey), onSuccess: apply });
}

export function useResetWhatsAppTemplate() {
  const apply = useApplyWhatsAppItem();
  return useMutation({ mutationFn: (eventKey: string) => notificationService.resetWhatsAppTemplate(eventKey), onSuccess: apply });
}

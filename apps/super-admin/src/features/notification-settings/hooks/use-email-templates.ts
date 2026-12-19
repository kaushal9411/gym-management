'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { emailTemplatesService } from '../services/email-templates.service';

const KEY = ['admin', 'notification-settings', 'email-templates'] as const;

export function useEmailTemplates() {
  return useQuery({ queryKey: KEY, queryFn: () => emailTemplatesService.list(), retry: false });
}

export function useSaveEmailTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...input }: { key: string; subject: string; body: string }) => emailTemplatesService.save(key, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useResetEmailTemplate() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (key: string) => emailTemplatesService.reset(key), onSuccess: () => qc.invalidateQueries({ queryKey: KEY }) });
}

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { adminWhatsAppService } from '../services/whatsapp.service';
import type { SaveWhatsAppConfigInput, TestWhatsAppInput, WhatsAppTemplateMapping } from '../types';

const KEY = ['admin', 'notification-settings', 'whatsapp'] as const;
const TEMPLATES_KEY = [...KEY, 'templates'] as const;

export function useWhatsAppConfig() {
  return useQuery({ queryKey: KEY, queryFn: () => adminWhatsAppService.get(), retry: false });
}

export function useSaveWhatsAppConfig() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (input: SaveWhatsAppConfigInput) => adminWhatsAppService.save(input), onSuccess: (data) => qc.setQueryData(KEY, data) });
}

export function useRemoveWhatsAppConfig() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => adminWhatsAppService.remove(), onSuccess: (data) => qc.setQueryData(KEY, data) });
}

export function useRegenerateWhatsAppVerifyToken() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => adminWhatsAppService.regenerateVerifyToken(), onSuccess: (data) => qc.setQueryData(KEY, data) });
}

export function useTestWhatsApp() {
  return useMutation({ mutationFn: (input: TestWhatsAppInput) => adminWhatsAppService.test(input) });
}

export function useWhatsAppTemplates() {
  return useQuery({ queryKey: TEMPLATES_KEY, queryFn: () => adminWhatsAppService.getTemplates(), retry: false });
}

export function useSaveWhatsAppTemplates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (templates: WhatsAppTemplateMapping[]) => adminWhatsAppService.saveTemplates(templates),
    onSuccess: (data) => {
      qc.setQueryData(TEMPLATES_KEY, data);
      void qc.invalidateQueries({ queryKey: KEY, exact: true }); // templateCount on the config view
    },
  });
}

export function useWhatsAppUsage(month: string) {
  return useQuery({ queryKey: [...KEY, 'usage', month], queryFn: () => adminWhatsAppService.usage(month), retry: false });
}

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { adminWhatsAppService } from '../services/whatsapp.service';
import type { SaveWhatsAppConfigInput, TestWhatsAppInput, WhatsAppRequestFilter, WhatsAppTemplateMapping } from '../types';

const KEY = ['admin', 'notification-settings', 'whatsapp'] as const;
const TEMPLATES_KEY = [...KEY, 'templates'] as const;
const REQUESTS_KEY = [...KEY, 'requests'] as const;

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

export function useWhatsAppRequests(status: WhatsAppRequestFilter) {
  return useQuery({ queryKey: [...REQUESTS_KEY, status], queryFn: () => adminWhatsAppService.listRequests(status), retry: false });
}

export function useApproveWhatsAppRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string; templateName: string; languageCode: string }) => adminWhatsAppService.approveRequest(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: REQUESTS_KEY }),
  });
}

export function useRejectWhatsAppRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => adminWhatsAppService.rejectRequest(id, reason),
    onSuccess: () => void qc.invalidateQueries({ queryKey: REQUESTS_KEY }),
  });
}

export function useRevokeWhatsAppRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => adminWhatsAppService.revokeRequest(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: REQUESTS_KEY }),
  });
}

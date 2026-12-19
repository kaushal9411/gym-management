import { apiClient, toAdminServiceError } from '@/features/auth/services/api-client';
import type { SaveWhatsAppConfigInput, TestWhatsAppInput, TestWhatsAppResult, WhatsAppConfig, WhatsAppRequestFilter, WhatsAppTemplateMapping, WhatsAppTemplateRequest, WhatsAppTemplateRequests, WhatsAppTemplates, WhatsAppUsage } from '../types';

interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data: T;
}

const PATH = '/admin/notification-settings/whatsapp';

async function call<T>(fn: () => Promise<{ data: ApiEnvelope<T> }>): Promise<T> {
  try {
    return (await fn()).data.data;
  } catch (error) {
    throw toAdminServiceError(error);
  }
}

class AdminWhatsAppService {
  get = () => call(() => apiClient.get<ApiEnvelope<WhatsAppConfig>>(PATH));
  save = (input: SaveWhatsAppConfigInput) => call(() => apiClient.put<ApiEnvelope<WhatsAppConfig>>(PATH, input));
  remove = () => call(() => apiClient.delete<ApiEnvelope<WhatsAppConfig>>(PATH));
  regenerateVerifyToken = () => call(() => apiClient.post<ApiEnvelope<WhatsAppConfig>>(`${PATH}/verify-token/regenerate`, {}));
  test = (input: TestWhatsAppInput) => call(() => apiClient.post<ApiEnvelope<TestWhatsAppResult>>(`${PATH}/test`, input));
  getTemplates = () => call(() => apiClient.get<ApiEnvelope<WhatsAppTemplates>>(`${PATH}/templates`));
  saveTemplates = (templates: WhatsAppTemplateMapping[]) => call(() => apiClient.put<ApiEnvelope<WhatsAppTemplates>>(`${PATH}/templates`, { templates }));
  usage = (month: string) => call(() => apiClient.get<ApiEnvelope<WhatsAppUsage>>(`${PATH}/usage`, { params: { month } }));
  listRequests = (status: WhatsAppRequestFilter) => call(() => apiClient.get<ApiEnvelope<WhatsAppTemplateRequests>>(`${PATH}/requests`, { params: { status } }));
  approveRequest = (id: string, input: { templateName: string; languageCode: string }) => call(() => apiClient.post<ApiEnvelope<WhatsAppTemplateRequest>>(`${PATH}/requests/${id}/approve`, input));
  rejectRequest = (id: string, reason: string) => call(() => apiClient.post<ApiEnvelope<WhatsAppTemplateRequest>>(`${PATH}/requests/${id}/reject`, { reason }));
  revokeRequest = (id: string) => call(() => apiClient.post<ApiEnvelope<WhatsAppTemplateRequest>>(`${PATH}/requests/${id}/revoke`, {}));
}

export const adminWhatsAppService = new AdminWhatsAppService();

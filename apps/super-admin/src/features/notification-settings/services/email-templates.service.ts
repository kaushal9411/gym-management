import { apiClient, toAdminServiceError } from '@/features/auth/services/api-client';
import type { EmailTemplate } from '../types';

interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data: T;
}

const PATH = '/admin/notification-settings/email-templates';

async function call<T>(fn: () => Promise<{ data: ApiEnvelope<T> }>): Promise<T> {
  try {
    return (await fn()).data.data;
  } catch (error) {
    throw toAdminServiceError(error);
  }
}

class EmailTemplatesService {
  list = () => call(() => apiClient.get<ApiEnvelope<{ templates: EmailTemplate[] }>>(PATH));
  save = (key: string, input: { subject: string; body: string }) => call(() => apiClient.put<ApiEnvelope<EmailTemplate>>(`${PATH}/${key}`, input));
  reset = (key: string) => call(() => apiClient.delete<ApiEnvelope<EmailTemplate>>(`${PATH}/${key}`));
}

export const emailTemplatesService = new EmailTemplatesService();

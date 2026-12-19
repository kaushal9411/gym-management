import type { Request, Response } from 'express';

import { sendSuccess } from '../../../core/http/response';
import { adminEmailTemplateService } from '../services/admin-email-template.service';
import { adminWhatsAppRequestService, type WhatsAppRequestFilter } from '../services/admin-whatsapp-request.service';

/** Default email texts + the review queue for gyms' own WhatsApp texts. */
export class AdminMessageTemplateController {
  async listEmail(_req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminEmailTemplateService.list());
  }

  async saveEmail(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminEmailTemplateService.save(req.params.key!, req.body as { subject: string; body: string }, req.admin!.sub, req.admin!.role), 'Email template saved.');
  }

  async removeEmail(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminEmailTemplateService.remove(req.params.key!, req.admin!.sub, req.admin!.role), 'Built-in text restored.');
  }

  async listRequests(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminWhatsAppRequestService.list((req.query as unknown as { status: WhatsAppRequestFilter }).status));
  }

  async approve(req: Request, res: Response): Promise<void> {
    const { view, checkedWithMeta } = await adminWhatsAppRequestService.approve(req.params.id!, req.body as { templateName: string; languageCode: string }, req.admin!.sub, req.admin!.role);
    sendSuccess(res, view, checkedWithMeta ? 'Approved. The gym uses it from now on.' : 'Approved without checking with Meta (add the WhatsApp Business Account ID to check automatically).');
  }

  async reject(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminWhatsAppRequestService.reject(req.params.id!, (req.body as { reason: string }).reason, req.admin!.sub, req.admin!.role), 'Request rejected.');
  }

  async revoke(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminWhatsAppRequestService.revoke(req.params.id!, req.admin!.sub, req.admin!.role), 'The gym uses the default template again.');
  }
}

export const adminMessageTemplateController = new AdminMessageTemplateController();

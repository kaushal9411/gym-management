import type { Request, Response } from 'express';

import { sendSuccess } from '../../../core/http/response';
import { adminWhatsAppService } from '../services/admin-whatsapp.service';
import type { TestWhatsAppInput, UpdateWhatsAppConfigInput, UpdateWhatsAppTemplatesInput } from '../validators/admin-whatsapp.validators';

export class AdminWhatsAppController {
  async getConfig(_req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminWhatsAppService.getView());
  }

  async updateConfig(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminWhatsAppService.update(req.body as UpdateWhatsAppConfigInput, req.admin!.sub, req.admin!.role), 'WhatsApp settings saved.');
  }

  async clearConfig(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminWhatsAppService.clear(req.admin!.sub, req.admin!.role), 'Saved WhatsApp credentials removed.');
  }

  async regenerateVerifyToken(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminWhatsAppService.regenerateVerifyToken(req.admin!.sub, req.admin!.role), 'New verify token generated - update it in the Meta dashboard.');
  }

  async sendTest(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminWhatsAppService.sendTest(req.body as TestWhatsAppInput, req.admin!.sub, req.admin!.role));
  }

  async getTemplates(_req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminWhatsAppService.getTemplates());
  }

  async updateTemplates(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminWhatsAppService.updateTemplates(req.body as UpdateWhatsAppTemplatesInput, req.admin!.sub, req.admin!.role), 'WhatsApp templates saved.');
  }

  async usage(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await adminWhatsAppService.usage((req.query as { month?: string }).month));
  }
}

export const adminWhatsAppController = new AdminWhatsAppController();

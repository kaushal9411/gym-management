import type { NotificationTemplateType } from '@prisma/client';
import type { Request, Response } from 'express';

import { sendSuccess } from '../../../core/http/response';
import { actorFrom } from '../../authentication/utils/actor.util';
import { notificationTemplateService } from '../services/notification-template.service';
import { TenantWhatsAppTemplateService } from '../services/tenant-whatsapp-template.service';

const whatsapp = (req: Request): TenantWhatsAppTemplateService => new TenantWhatsAppTemplateService(req.tenant!.id);

export class NotificationTemplateController {
  async list(req: Request, res: Response): Promise<void> {
    const templates = await notificationTemplateService.list(req.tenant!.id);
    sendSuccess(res, templates);
  }

  async update(req: Request, res: Response): Promise<void> {
    const template = await notificationTemplateService.update(req.tenant!.id, req.params.type as NotificationTemplateType, req.body, actorFrom(req));
    sendSuccess(res, template, 'Template updated.');
  }

  async reset(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await notificationTemplateService.reset(req.tenant!.id, req.params.type as NotificationTemplateType, actorFrom(req)), 'Back to the default.');
  }

  async listWhatsApp(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await whatsapp(req).list());
  }

  async submitWhatsApp(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await whatsapp(req).submit(req.params.eventKey!, (req.body as { bodyText: string }).bodyText, actorFrom(req)), 'Sent for approval.');
  }

  async cancelWhatsAppRequest(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await whatsapp(req).cancelRequest(req.params.eventKey!, actorFrom(req)), 'Request removed.');
  }

  async resetWhatsApp(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await whatsapp(req).useDefault(req.params.eventKey!, actorFrom(req)), 'Back to the default.');
  }
}

export const notificationTemplateController = new NotificationTemplateController();

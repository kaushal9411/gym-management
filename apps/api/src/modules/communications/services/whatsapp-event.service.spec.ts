import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ on: true, allowed: true, template: null as null | Record<string, unknown>, enqueue: vi.fn(), log: vi.fn(), prepare: vi.fn(), quota: vi.fn() }));

vi.mock('../../../infrastructure/database/prisma', () => ({ prisma: { tenant: { findUnique: vi.fn(async () => ({ name: 'Iron Gym' })) } } }));
vi.mock('../../../infrastructure/queue/whatsapp.queue', () => ({ enqueueWhatsApp: h.enqueue }));
vi.mock('../../tenant-notifications/repositories/notification-delivery-log.repository', () => ({ recordNotificationDelivery: h.log }));
vi.mock('../../tenant-notifications/services/channel-gate.service', () => ({
  isChannelSwitchedOn: vi.fn(async () => h.on),
  checkAndConsumeChannelQuota: h.quota,
}));
vi.mock('./channel-sender.service', () => ({ NO_WHATSAPP_TEMPLATE_MESSAGE: 'no template', prepareWhatsAppTemplate: h.prepare }));

import { sendWhatsAppEvent, sendWhatsAppOtp } from './whatsapp-event.service';

const TEMPLATE = { name: 't', languageCode: 'en', bodyParams: ['x'], headerParams: [] };
const invite = { tenantId: 't1', phone: '9876543210', eventKey: 'PORTAL_INVITE', vars: { memberName: 'Asha', link: 'https://x/secret-token' }, logText: 'Invite' };

describe('WhatsApp copies of directly-sent emails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.on = true;
    h.allowed = true;
    h.template = TEMPLATE;
    h.prepare.mockImplementation(async () => h.template);
    h.quota.mockImplementation(async () => (h.allowed ? { allowed: true } : { allowed: false, reason: 'quota_exceeded' }));
  });

  it('sends with the gym name filled in, and never puts the link in the Message Log text', async () => {
    await sendWhatsAppEvent(invite);
    expect(h.prepare).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ eventKey: 'PORTAL_INVITE', vars: expect.objectContaining({ gymName: 'Iron Gym', link: 'https://x/secret-token' }) }));
    expect(h.enqueue).toHaveBeenCalledTimes(1);
    expect(h.enqueue.mock.calls[0]![0].body).toBe('Invite');
  });

  it('is completely silent for a gym with WhatsApp off, or a person with no phone', async () => {
    await sendWhatsAppEvent({ ...invite, phone: null });
    h.on = false;
    await sendWhatsAppEvent(invite);
    expect(h.enqueue).not.toHaveBeenCalled();
    expect(h.log).not.toHaveBeenCalled();
    expect(h.quota).not.toHaveBeenCalled();
  });

  it('records why nothing was sent when no template is mapped (no quota used) or the quota is gone', async () => {
    h.template = null;
    await sendWhatsAppEvent(invite);
    expect(h.quota).not.toHaveBeenCalled();
    expect(h.log).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'SKIPPED_DISABLED', errorMessage: 'no template' }));
    h.template = TEMPLATE;
    h.allowed = false;
    await sendWhatsAppEvent(invite);
    expect(h.log).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'SKIPPED_QUOTA' }));
    expect(h.enqueue).not.toHaveBeenCalled();
  });

  it('never throws — the email has already gone out', async () => {
    h.prepare.mockRejectedValueOnce(new Error('redis down'));
    await expect(sendWhatsAppEvent(invite)).resolves.toBeUndefined();
  });

  it('login OTP: carries the copy-code value, is never logged and ignores the gym toggle and quota', async () => {
    h.on = false;
    await sendWhatsAppOtp({ tenantId: 't1', phone: '9876543210', code: '482913' });
    const job = h.enqueue.mock.calls[0]![0];
    expect(job.template.otpCode).toBe('482913');
    expect(job.skipDeliveryLog).toBe(true);
    expect(job.body).not.toContain('482913');
    expect(h.quota).not.toHaveBeenCalled();
  });

  it('login OTP: silently email/SMS-only until a template is mapped', async () => {
    h.template = null;
    await sendWhatsAppOtp({ tenantId: 't1', phone: '9876543210', code: '482913' });
    expect(h.enqueue).not.toHaveBeenCalled();
    expect(h.log).not.toHaveBeenCalled();
  });
});

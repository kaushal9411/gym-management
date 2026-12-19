import { ValidationError } from '../../../core/errors/app-error';
import { metaWhatsAppClient } from '../../../infrastructure/whatsapp/meta-whatsapp.client';

import { loadWhatsAppConfig } from './whatsapp-config.service';

/**
 * Asks Meta whether the template really exists, is approved and takes the same number of variables - otherwise every
 * message using it would fail. Returns null (and lets the admin's word stand) when Meta cannot be asked: no WhatsApp
 * Business Account ID saved, or Meta is unreachable.
 */
export async function checkTemplateInMeta(input: { templateName: string; languageCode: string }, variableCount: number): Promise<{ imageHeader: boolean } | null> {
  const found = await metaWhatsAppClient.findTemplate(input.templateName, input.languageCode, await loadWhatsAppConfig());
  if (found === 'UNKNOWN') return null;
  const fail = (message: string) => new ValidationError(message, { fields: [{ field: 'templateName', message }] });
  if (found === null) throw fail(`Meta has no template named "${input.templateName}" in the language "${input.languageCode}". Create it there first.`);
  if (found.status !== 'APPROVED') throw fail(`Meta has not approved "${input.templateName}" yet (status: ${found.status.toLowerCase()}). Save it here after Meta does.`);
  if (found.variableCount !== variableCount) throw fail(`"${input.templateName}" has ${found.variableCount} variables in Meta, but this message has ${variableCount}. Both must have the same text.`);
  return found;
}

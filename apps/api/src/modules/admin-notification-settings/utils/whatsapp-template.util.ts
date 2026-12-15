/** One super-admin mapping row: an app event -> an approved Meta template and the variables filling its placeholders in order. */
export interface WhatsAppTemplateMapping {
  eventKey: string;
  templateName: string;
  /** Meta language code of the approved template, e.g. `en`, `en_US`, `hi`. */
  languageCode: string;
  /** Variable names filling body `{{1}}`, `{{2}}`, ... in order. */
  bodyParams: string[];
  /** Variable names filling a TEXT header's `{{1}}` (Meta allows at most one). */
  headerParams: string[];
}

/** What the WhatsApp queue job carries — fully resolved, so the worker never needs the mapping again. */
export interface ResolvedWhatsAppTemplate {
  name: string;
  languageCode: string;
  bodyParams: string[];
  headerParams: string[];
}

/** Meta's body parameter limit is 1024 characters for the whole body; keep each value well inside it. */
const MAX_PARAM_LENGTH = 900;

/**
 * Meta rejects template parameters containing new-lines, tabs or more than four consecutive spaces (error 132018),
 * and an empty parameter (error 131008). Collapse whitespace to single spaces and never send an empty value.
 */
export function sanitizeTemplateParam(value: string | undefined | null): string {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '-';
  return text.length > MAX_PARAM_LENGTH ? `${text.slice(0, MAX_PARAM_LENGTH - 3)}...` : text;
}

/** Fills a mapping's ordered variable names from the event's values. Pure. */
export function buildWhatsAppTemplate(mapping: WhatsAppTemplateMapping, vars: Record<string, string>): ResolvedWhatsAppTemplate {
  return {
    name: mapping.templateName,
    languageCode: mapping.languageCode,
    bodyParams: mapping.bodyParams.map((name) => sanitizeTemplateParam(vars[name])),
    headerParams: mapping.headerParams.map((name) => sanitizeTemplateParam(vars[name])),
  };
}

/** Reads the JSON column defensively — anything malformed is dropped rather than breaking every send. */
export function readTemplateMappings(value: unknown): WhatsAppTemplateMapping[] {
  if (!Array.isArray(value)) return [];
  const out: WhatsAppTemplateMapping[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.eventKey !== 'string' || typeof r.templateName !== 'string' || typeof r.languageCode !== 'string') continue;
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    out.push({ eventKey: r.eventKey, templateName: r.templateName, languageCode: r.languageCode, bodyParams: strings(r.bodyParams), headerParams: strings(r.headerParams) });
  }
  return out;
}

/**
 * WhatsApp recipient in Meta's digits-only E.164 form (no `+`): India default — a bare 10-digit number gets `91`,
 * `0XXXXXXXXXX` drops the trunk 0, `0091...`/`00...` drop the international prefix. Returns null when the result is not
 * a plausible phone number (8-15 digits).
 */
export function toWhatsAppNumber(phone: string): string | null {
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** Masks a phone for logs / audits: keeps the last 4 digits. */
export function maskPhoneDigits(phone: string): string {
  const d = phone.replace(/\D/g, '');
  return d.length <= 4 ? '****' : `${'*'.repeat(d.length - 4)}${d.slice(-4)}`;
}

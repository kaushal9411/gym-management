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
  /** The template has an IMAGE header in Meta: the gym's logo is sent in it. */
  logoHeader?: boolean;
  /** The wording with named placeholders, shown to gyms. Absent on mappings saved before it existed. */
  bodyText?: string | null;
}

/** What the WhatsApp queue job carries — fully resolved, so the worker never needs the mapping again. */
export interface ResolvedWhatsAppTemplate {
  name: string;
  languageCode: string;
  bodyParams: string[];
  headerParams: string[];
  /** Link for an IMAGE header - the gym's logo. */
  headerImageUrl?: string;
  /** Authentication templates only: the code, repeated as the "Copy code" button's parameter. */
  otpCode?: string;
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
    out.push({ eventKey: r.eventKey, templateName: r.templateName, languageCode: r.languageCode, bodyParams: strings(r.bodyParams), headerParams: strings(r.headerParams), ...(r.logoHeader === true ? { logoHeader: true } : {}), ...(typeof r.bodyText === 'string' && r.bodyText ? { bodyText: r.bodyText } : {}) });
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

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
export const MAX_TEMPLATE_TEXT = 900;
const MAX_TEMPLATE_VARS = 10;

/** Placeholder names in order of appearance, repeats included — exactly Meta's {{1}}, {{2}}, ... */
export function templateTextParams(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1]!);
}

/** The text in the form Meta's template editor wants: named placeholders become {{1}}, {{2}}, ... */
export function toMetaBody(text: string): string {
  let n = 0;
  return text.replace(PLACEHOLDER, () => `{{${(n += 1)}}}`);
}

/** Everything Meta would reject (or that would make the message useless) in friendly words. Empty = fine. Pure. */
export function templateTextIssues(text: string, allowed: readonly string[], required: readonly string[]): string[] {
  const issues: string[] = [];
  const params = templateTextParams(text);
  const token = (name: string) => `{{${name}}}`;
  const unknown = [...new Set(params.filter((p) => !allowed.includes(p)))];
  if (unknown.length) issues.push(`${unknown.map(token).join(', ')} cannot be used in this message.`);
  if (/\{\{|\}\}/.test(text.replace(PLACEHOLDER, ''))) issues.push('A placeholder is incomplete: write it as {{name}}.');
  const missing = required.filter((r) => !params.includes(r));
  if (missing.length) issues.push(`The message must include ${missing.map(token).join(' and ')}.`);
  if (text.length < 10) issues.push('The message is too short.');
  if (text.length > MAX_TEMPLATE_TEXT) issues.push(`The message can have at most ${MAX_TEMPLATE_TEXT} characters.`);
  if (params.length > MAX_TEMPLATE_VARS) issues.push(`Use at most ${MAX_TEMPLATE_VARS} placeholders.`);
  if (/^\s*\{\{/.test(text) || /\}\}\s*$/.test(text)) issues.push('WhatsApp does not allow a message to start or end with a placeholder. Add some words there.');
  if (/\}\}\s*\{\{/.test(text)) issues.push('Put some words between two placeholders.');
  if (/\t|\n{3,}| {5,}/.test(text)) issues.push('Remove tabs, extra spaces and extra blank lines.');
  return issues;
}

/** Line endings and outer whitespace normalised; everything else is the author's. */
export function normaliseTemplateText(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

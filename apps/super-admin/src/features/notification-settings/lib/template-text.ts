/** Pure text helpers for message templates. App text uses named placeholders (`{{memberName}}`); Meta wants `{{1}} {{2}}`. */

const token = () => /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

export const TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;
export const LANGUAGE_CODE = /^[a-z]{2,3}(_[A-Z]{2,3})?$/;
export const TEMPLATE_NAME_ERROR = 'Use only small letters, numbers and _ in the template name, exactly as it is in Meta.';
export const LANGUAGE_CODE_ERROR = 'The language code looks like en or en_US. Use the same one as in Meta.';

/** Placeholder names in order of appearance; a name used twice is listed twice (each gets its own number in Meta). */
export function extractPlaceholders(text: string): string[] {
  return [...text.matchAll(token())].map((m) => m[1]!);
}

/** `{{ name }}` -> `{{name}}`, trimmed: the exact form that is saved. */
export function normalizeText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(token(), (_, name: string) => `{{${name}}}`).trim();
}

/** Named placeholders -> Meta's numbered ones. */
export function toMetaBody(text: string): string {
  let n = 0;
  return normalizeText(text).replace(token(), () => `{{${(n += 1)}}}`);
}

export function fillPlaceholders(text: string, valueFor: (name: string) => string): string {
  return text.replace(token(), (_, name: string) => valueFor(name));
}

/** Broken braces or names that this message does not have. Null when fine. */
export function placeholderError(text: string, allowed: string[]): string | null {
  const unknown = [...new Set(extractPlaceholders(text).filter((n) => !allowed.includes(n)))];
  if (unknown.length) return `${unknown.map((n) => `{{${n}}}`).join(', ')} cannot be used in this message. Use only the variables listed.`;
  if (/\{\{|\}\}/.test(text.replace(token(), ''))) return 'One variable is not written correctly. It must look like {{name}}.';
  return null;
}

/** Meta's rules for a template body (plus ours). Null when fine. */
export function whatsAppTextError(raw: string, allowed: string[]): string | null {
  const text = normalizeText(raw);
  if (text.length < 10) return 'Write at least 10 characters.';
  if (text.length > 900) return 'Keep the message to 900 characters or less.';
  const broken = placeholderError(text, allowed);
  if (broken) return broken;
  if (extractPlaceholders(text).length > 10) return 'Use at most 10 variables.';
  if (text.startsWith('{{')) return 'Meta does not allow a message that starts with a variable. Add a word before it.';
  if (text.endsWith('}}')) return 'Meta does not allow a message that ends with a variable. Add a word or a full stop after it.';
  if (/\}\}\s*\{\{/.test(text)) return 'Put some words between two variables.';
  if (text.includes('\t')) return 'Remove the tab spaces from the message.';
  if (/\n[^\S\n]*\n[^\S\n]*\n/.test(text)) return 'Leave at most one empty line in a row.';
  return null;
}

const SAMPLES: Record<string, string> = {
  memberName: 'Rahul Sharma', firstName: 'Rahul', lastName: 'Sharma', staffName: 'Priya Singh', name: 'Rahul Sharma',
  gymName: 'Iron Fitness', tenantName: 'Iron Fitness', memberCode: 'MEM-0042', roleName: 'Trainer', planName: 'Gold Monthly',
  endDate: '31 Jan 2027', dueDate: '31 Jan 2027', expiryStatus: 'expires soon', amount: '₹1,500', amountDue: '₹1,500',
  paymentNumber: 'PAY-0105', invoiceNumber: 'INV-0105', invoiceStatus: 'Due', daysLeft: '3', daysAway: '7', time: '7:30 AM',
  direction: 'in', className: 'Yoga', classDate: '31 Jan 2027', classTime: '7:00 AM', link: 'https://example.com/invite', code: '123456',
};

/** Simple example value for previews when the server gives none. */
export function sampleValue(name: string): string {
  return SAMPLES[name] ?? name.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

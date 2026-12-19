import type { WhatsAppTemplateItem } from '../types';

export const TITLE_MAX = 200;
export const WHATSAPP_MAX = 900;
const WHATSAPP_MIN = 10;
const WHATSAPP_MAX_PLACEHOLDERS = 10;

/** Same shape the API fills in: `{{name}}`, no spaces inside. */
const PLACEHOLDER = /\{\{(\w+)\}\}/g;

export const placeholder = (name: string): string => `{{${name}}}`;

const placeholdersIn = (text: string): string[] => Array.from(text.matchAll(PLACEHOLDER), (m) => m[1]!);

const joinNames = (names: string[]): string => names.map(placeholder).join(', ');

/** Unknown or half-typed placeholders, which would otherwise reach members as raw `{{…}}` text. */
export function placeholderError(text: string, allowed: string[]): string | undefined {
  const unknown = [...new Set(placeholdersIn(text).filter((name) => !allowed.includes(name)))];
  if (unknown.length) return `${joinNames(unknown)} can't be used in this message. Use only the details shown as buttons here.`;
  if (/\{\{|\}\}/.test(text.replace(PLACEHOLDER, ''))) return 'One of the {{ }} details is not written correctly. Delete it and add it again with the buttons.';
  return undefined;
}

/** Client mirror of the API's WhatsApp wording rules; returns the first problem in plain words. */
export function whatsAppTextError(raw: string, item: Pick<WhatsAppTemplateItem, 'variables' | 'requiredVariables'>): string | undefined {
  const text = raw.trim();
  if (text.length < WHATSAPP_MIN) return `Write at least ${WHATSAPP_MIN} characters.`;
  if (text.length > WHATSAPP_MAX) return `This message is too long. Use at most ${WHATSAPP_MAX} characters.`;

  const bad = placeholderError(
    text,
    item.variables.map((v) => v.name),
  );
  if (bad) return bad;

  const used = placeholdersIn(text);
  const missing = item.requiredVariables.filter((name) => !used.includes(name));
  if (missing.length) return `Please keep ${joinNames(missing)} in the message. Members need this detail.`;
  if (used.length > WHATSAPP_MAX_PLACEHOLDERS) return `Use at most ${WHATSAPP_MAX_PLACEHOLDERS} details like {{name}} in one message.`;
  if (/^\{\{\w+\}\}/.test(text)) return 'WhatsApp does not allow a message to start with a detail like {{name}}. Add a word before it, for example "Hi".';
  if (/\{\{\w+\}\}$/.test(text)) return 'WhatsApp does not allow a message to end with a detail like {{name}}. Add a word or a full stop after it.';
  if (/\}\}\s*\{\{/.test(text)) return 'Two details are next to each other. Add a word between them.';
  if (text.includes('\t')) return 'Remove the tab spaces from the message.';
  if (/\n[^\S\n]*\n[^\S\n]*\n/.test(text)) return 'Leave only one empty line between paragraphs.';
  return undefined;
}

export function fillSamples(text: string, variables: WhatsAppTemplateItem['variables']): string {
  const samples = new Map(variables.map((v) => [v.name, v.sample]));
  return text.replace(PLACEHOLDER, (match, name: string) => samples.get(name) ?? match);
}

/**
 * Puts `token` at the cursor of `el` (replacing any selection) and returns the
 * new value; the caret moves after the token once React has rendered it.
 * `atEnd` is for a field the user has not clicked yet, whose reported cursor
 * position is meaningless.
 */
export function insertAtCursor(el: HTMLInputElement | HTMLTextAreaElement | null, value: string, token: string, atEnd: boolean): string {
  const start = atEnd ? value.length : (el?.selectionStart ?? value.length);
  const end = atEnd ? start : (el?.selectionEnd ?? start);
  const caret = start + token.length;
  requestAnimationFrame(() => {
    el?.focus();
    el?.setSelectionRange(caret, caret);
  });
  return `${value.slice(0, start)}${token}${value.slice(end)}`;
}

import { TEMPLATES } from '../constants';
import type { AudienceFilter, Channel, TemplateKey } from '../types';
import { INITIAL_COMPOSER, type ComposerState, type PickedMember } from './composer';

/** Who a quick message goes to: named members, or a live filter (counted by the API when the window opens). */
export type QuickTarget = (
  | { kind: 'members'; members: PickedMember[]; skipped?: number; templateKey?: TemplateKey }
  | { kind: 'filter'; label: string; filter: AudienceFilter; templateKey: TemplateKey }
) & {
  /** Open with only this channel on (the WhatsApp buttons); left out = every channel that can send. */
  only?: Channel;
};

/** The API refuses inactive and deleted members, so they are never offered. */
export function isMessageable(m: { status: string; deletedAt?: string | null }): boolean {
  return !m.deletedAt && (m.status === 'ACTIVE' || m.status === 'FROZEN');
}

/** Best starting text for one member, from their running plan; `undefined` = the general text. */
export function templateForMembership(m: { status: string; endDate: string } | null | undefined): TemplateKey | undefined {
  if (!m || m.status !== 'ACTIVE') return undefined;
  const days = Math.ceil((new Date(m.endDate).getTime() - Date.now()) / 86_400_000);
  if (days < 0) return 'MEMBERSHIP_EXPIRED';
  return days <= 7 ? 'MEMBERSHIP_EXPIRING' : undefined;
}

export function targetToComposer(target: QuickTarget, channels: Channel[]): ComposerState {
  const t = TEMPLATES.find((x) => x.key === target.templateKey);
  return {
    ...INITIAL_COMPOSER,
    channels,
    ...(t ? { templateKey: t.key, title: t.title ?? '', body: t.body ?? '' } : {}),
    ...(target.kind === 'members'
      ? { mode: 'PICKED', picked: Object.fromEntries(target.members.map((m) => [m.id, m])) }
      : { mode: 'FILTERS', filter: target.filter }),
  };
}

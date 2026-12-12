import { EVENT_TYPES } from '@/features/invitations/contracts/types';
import { GUEST_STATUSES, SCREENS } from './protocol';

/**
 * The JSON the model answers with — one fixed object per profile (the start chat, an event's chat).
 * Written for the API's structured output: every key always present, no "either this or that" types,
 * no optional keys and no array or number bounds ('' / 0 / [] / false / "none" mean "nothing here";
 * the caps are tidy.ts's). Both are constants: they hold nothing of the host's, so the API can keep
 * their compiled form and the prompt in its cache.
 *
 * `reply` comes last on purpose: the model decides what it proposes before it writes what it says.
 */

type Json = Record<string, unknown>;
const s: Json = { type: 'string' };
const n: Json = { type: 'integer' };
const b: Json = { type: 'boolean' };
const list = (items: Json): Json => ({ type: 'array', items });
const oneOf = (values: readonly string[]): Json => ({ type: 'string', enum: [...values] });
const obj = (properties: Record<string, Json>): Json => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const who = obj({
  refs: list(s),
  names: list(s),
  group: s,
  status: oneOf(GUEST_STATUSES),
});

export const START_SCREENS = ['none', 'events', 'billing', 'support'] as const;

export const AGENT_START_SCHEMA = obj({
  details: obj({
    eventType: oneOf(['', ...EVENT_TYPES]),
    primary: s,
    secondary: s,
    parents: s,
    age: n,
    date: s,
    startTime: s,
    venueName: s,
    venueAddress: s,
  }),
  templates: list(s),
  screen: oneOf(START_SCREENS),
  options: list(s),
  suggestions: list(s),
  reply: s,
});

export const AGENT_EVENT_SCHEMA = obj({
  edit: s,
  seating: obj({
    instruction: s,
    auto: oneOf(['no', 'confirmed', 'everyone']),
    tables: n,
    seats: n,
  }),
  addGuests: list(obj({ name: s, phone: s, partySize: n, group: s })),
  updateGuests: list(obj({ guest: s, name: s, phone: s, partySize: n, group: s })),
  removeGuests: who,
  setAnswers: list(obj({ who, answer: oneOf(['coming', 'declined', 'none']), count: n })),
  show: obj({ list: oneOf(['none', 'guests']), who }),
  publish: b,
  screen: oneOf(['none', ...SCREENS]),
  options: list(s),
  suggestions: list(s),
  reply: s,
});

/** What structured output refuses or cannot compile, counted over a schema (a test holds both to it). */
export function schemaFaults(schema: unknown, path = '$'): string[] {
  const faults: string[] = [];
  if (!schema || typeof schema !== 'object') return [`${path}: not a schema`];
  const node = schema as Json;
  for (const key of [
    'anyOf',
    'oneOf',
    'allOf',
    'not',
    '$ref',
    'minItems',
    'maxItems',
    'minimum',
    'maximum',
    'minLength',
    'maxLength',
    'pattern',
    'format',
  ])
    if (key in node) faults.push(`${path}: ${key}`);
  if (Array.isArray(node.type)) faults.push(`${path}: a list of types`);
  if (node.type === 'object') {
    const props = (node.properties ?? {}) as Record<string, Json>;
    const required = new Set((node.required as string[] | undefined) ?? []);
    if (node.additionalProperties !== false) faults.push(`${path}: additionalProperties`);
    for (const key of Object.keys(props)) {
      if (!required.has(key)) faults.push(`${path}.${key}: optional`);
      faults.push(...schemaFaults(props[key], `${path}.${key}`));
    }
  }
  if (node.type === 'array') faults.push(...schemaFaults(node.items, `${path}[]`));
  return faults;
}

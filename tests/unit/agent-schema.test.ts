import { describe, expect, it } from 'vitest';
import { EVENT_TYPES } from '@/features/invitations/contracts/types';
import { GUEST_STATUSES, SCREENS } from '@/features/agent/model/protocol';
import {
  AGENT_EVENT_SCHEMA,
  AGENT_START_SCHEMA,
  START_SCREENS,
  schemaFaults,
} from '@/features/agent/model/schema';
import { tidyEvent, tidyStart } from '@/features/agent/model/tidy';

/**
 * The JSON the agent's model answers with (features/agent/model/schema.ts). The API's structured
 * output compiles these two schemas, so they must stay inside what it takes: every object closed and
 * every key required, no unions, no bounds. The walker below is written apart from `schemaFaults`, so
 * a hole in one is caught by the other.
 */

type Json = Record<string, unknown>;

const SCHEMAS: [string, Json][] = [
  ['start', AGENT_START_SCHEMA],
  ['event', AGENT_EVENT_SCHEMA],
];

/** Every node of a schema with its path (objects' properties and arrays' items). */
function nodes(schema: Json, path = '$'): { path: string; node: Json }[] {
  const out = [{ path, node: schema }];
  if (schema.type === 'object')
    for (const [key, child] of Object.entries((schema.properties ?? {}) as Record<string, Json>))
      out.push(...nodes(child, `${path}.${key}`));
  if (schema.type === 'array') out.push(...nodes(schema.items as Json, `${path}[]`));
  return out;
}

/** The only words these schemas may use (anything else is a constraint or a union the API may refuse). */
const KEYWORDS = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum']);
const TYPES = new Set(['object', 'array', 'string', 'integer', 'boolean']);
/** The value of an enum that means "nothing here". */
const NOTHING = ['', 'none', 'no', 'any'];

describe.each(SCHEMAS)('the %s schema', (_name, schema) => {
  it('has no faults by the file’s own count', () => {
    expect(schemaFaults(schema)).toEqual([]);
  });

  it('closes every object and requires every key, in the order they are written', () => {
    const objects = nodes(schema).filter(({ node }) => node.type === 'object');
    expect(objects.length).toBeGreaterThan(1);
    for (const { path, node } of objects) {
      expect(node.additionalProperties, path).toBe(false);
      expect(node.required, path).toEqual(Object.keys(node.properties as Json));
      expect(Object.keys(node.properties as Json).length, path).toBeGreaterThan(0);
    }
  });

  it('uses plain single types only: no unions, no references, no bounds, no formats', () => {
    for (const { path, node } of nodes(schema)) {
      expect(typeof node.type, path).toBe('string');
      expect(TYPES.has(node.type as string), `${path}: ${String(node.type)}`).toBe(true);
      for (const key of Object.keys(node)) expect(KEYWORDS.has(key), `${path}: ${key}`).toBe(true);
      if (node.type === 'array') expect(node.items, path).toBeTypeOf('object');
    }
  });

  it('stays within the structured-output limits: no optional and no union-typed parameter at all', () => {
    let optional = 0;
    let unions = 0;
    for (const { node } of nodes(schema)) {
      if (Array.isArray(node.type) || 'anyOf' in node || 'oneOf' in node) unions++;
      if (node.type === 'object') {
        const required = new Set(node.required as string[]);
        optional += Object.keys(node.properties as Json).filter((k) => !required.has(k)).length;
      }
    }
    // the API's limits are 24 optional parameters and 16 union-typed ones; the file promises none
    expect(optional).toBe(0);
    expect(unions).toBe(0);
  });

  it('gives every enum distinct strings and a value that means "nothing"', () => {
    const enums = nodes(schema).filter(({ node }) => 'enum' in node);
    expect(enums.length).toBeGreaterThan(0);
    for (const { path, node } of enums) {
      const values = node.enum as unknown[];
      expect(node.type, path).toBe('string');
      expect(
        values.every((v) => typeof v === 'string'),
        path,
      ).toBe(true);
      expect(new Set(values).size, path).toBe(values.length);
      expect(
        values.some((v) => NOTHING.includes(v as string)),
        `${path}: no empty value`,
      ).toBe(true);
    }
  });

  it('ends with the reply (the model decides what it proposes before it writes what it says)', () => {
    const keys = Object.keys(schema.properties as Json);
    expect(keys.at(-1)).toBe('reply');
    expect(keys).toEqual(expect.arrayContaining(['options', 'suggestions']));
  });

  it('is a constant that survives JSON (the API caches its compiled form)', () => {
    const once = JSON.stringify(schema);
    expect(JSON.stringify(JSON.parse(once))).toBe(once);
    expect(once).not.toMatch(/\$ref|\$defs|definitions/);
    // comfortably small: a schema is sent on every request
    expect(once.length).toBeLessThan(4000);
  });
});

describe('what the schemas offer', () => {
  const props = (schema: Json) => schema.properties as Record<string, Json>;

  it('the start chat: every event type, and only the screens that need no event', () => {
    const details = props(props(AGENT_START_SCHEMA).details!);
    expect(details.eventType!.enum).toEqual(['', ...EVENT_TYPES]);
    expect(Object.keys(details)).toEqual([
      'eventType',
      'primary',
      'secondary',
      'parents',
      'age',
      'date',
      'startTime',
      'venueName',
      'venueAddress',
    ]);
    expect(props(AGENT_START_SCHEMA).screen!.enum).toEqual([...START_SCREENS]);
    for (const screen of START_SCREENS)
      if (screen !== 'none') expect(SCREENS as readonly string[]).toContain(screen);
  });

  it('an event’s chat: every screen, every status, and the same selector wherever guests are chosen', () => {
    const p = props(AGENT_EVENT_SCHEMA);
    expect(p.screen!.enum).toEqual(['none', ...SCREENS]);
    const who = p.removeGuests!;
    expect(props(who).status!.enum).toEqual([...GUEST_STATUSES]);
    expect(Object.keys(props(who))).toEqual(['refs', 'names', 'group', 'status']);
    expect(props(p.show!).who).toEqual(who);
    expect(props(p.setAnswers!.items as Json).who).toEqual(who);
  });
});

describe('schemaFaults', () => {
  const closed = (properties: Record<string, Json>, more: Json = {}): Json => ({
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
    ...more,
  });

  it('takes a plain closed object', () => {
    expect(
      schemaFaults(closed({ a: { type: 'string' }, b: { type: 'array', items: { type: 'integer' } } })),
    ).toEqual([]);
  });

  it.each([
    [
      'an optional key',
      { type: 'object', properties: { a: { type: 'string' } }, required: [], additionalProperties: false },
    ],
    ['an open object', { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }],
    ['additionalProperties: true', closed({ a: { type: 'string' } }, { additionalProperties: true })],
    ['anyOf', closed({ a: { anyOf: [{ type: 'string' }, { type: 'null' }] } })],
    ['oneOf', closed({ a: { oneOf: [{ type: 'string' }] } })],
    ['allOf', closed({ a: { allOf: [{ type: 'string' }] } })],
    ['a reference', closed({ a: { $ref: '#/x' } })],
    ['a list of types', closed({ a: { type: ['string', 'null'] } })],
    ['a string bound', closed({ a: { type: 'string', maxLength: 5 } })],
    ['a pattern', closed({ a: { type: 'string', pattern: '^x$' } })],
    ['a format', closed({ a: { type: 'string', format: 'date' } })],
    ['a number bound', closed({ a: { type: 'integer', minimum: 0 } })],
    ['an array bound', closed({ a: { type: 'array', items: { type: 'string' }, maxItems: 3 } })],
    [
      'a fault inside an array’s items',
      closed({ a: { type: 'array', items: { type: 'string', minLength: 1 } } }),
    ],
    [
      'a fault three levels down',
      closed({ a: closed({ b: { type: 'array', items: closed({ c: { type: 'integer', maximum: 9 } }) } }) }),
    ],
    ['an array without items', closed({ a: { type: 'array' } })],
  ])('counts %s', (_what, schema) => {
    expect(schemaFaults(schema).length).toBeGreaterThan(0);
  });

  it('says where the fault is', () => {
    const faults = schemaFaults(
      closed({ list: { type: 'array', items: closed({ n: { type: 'integer', maximum: 3 } }) } }),
    );
    expect(faults).toEqual(['$.list[].n: maximum']);
  });

  it.each([null, undefined, 'string', 7, true])('calls %s not a schema, without throwing', (value) => {
    expect(schemaFaults(value)).toEqual(['$: not a schema']);
  });
});

// ─── the schema and the reader agree ────────────────────────────────────────────────────────────────

/** An answer with every key present and nothing in it: '' / 0 / [] / false / the enum's empty value. */
function emptyOf(node: Json): unknown {
  if (Array.isArray(node.enum)) return (node.enum as string[]).find((v) => NOTHING.includes(v));
  switch (node.type) {
    case 'object':
      return Object.fromEntries(
        Object.entries(node.properties as Record<string, Json>).map(([k, child]) => [k, emptyOf(child)]),
      );
    case 'array':
      return [];
    case 'integer':
      return 0;
    case 'boolean':
      return false;
    default:
      return '';
  }
}

describe('an answer with nothing in it', () => {
  it('an event’s chat: no card, nothing dropped (the empty values really mean "nothing")', () => {
    const raw = { ...(emptyOf(AGENT_EVENT_SCHEMA) as Json), reply: 'במה אפשר לעזור?' };
    const answer = tidyEvent(raw, {
      guests: [{ id: 'a', name: 'דנה כהן', group: 'חברים', status: 'coming', sent: true }],
      refs: new Map([['a', 'g111111']]),
      seating: true,
      seatingAuto: true,
      hostText: 'שלום',
    });
    expect(answer.cards).toEqual([]);
    expect(answer.dropped).toEqual([]);
    expect(answer.reply).toBe('במה אפשר לעזור?');
    expect(answer.scripted).toBeUndefined();
  });

  it('the start chat: no card, and the details known so far are kept', () => {
    const known = {
      eventType: 'wedding' as const,
      primary: 'דנה',
      secondary: 'יוסי',
      parents: null,
      age: null,
      date: null,
      startTime: null,
      venueName: null,
      venueAddress: null,
    };
    const raw = { ...(emptyOf(AGENT_START_SCHEMA) as Json), reply: 'מתי האירוע?' };
    const answer = tidyStart(raw, { known, catalog: [], paid: false, canCreate: true, today: '2026-12-12' });
    expect(answer.cards).toEqual([]);
    expect(answer.details).toEqual(known);
    expect(answer.reply).toBe('מתי האירוע?');
  });
});

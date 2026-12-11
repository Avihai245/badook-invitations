import { describe, expect, it } from 'vitest';
import { sameJson } from '@/features/invitations/editor/state/useAutosave';

describe('sameJson', () => {
  it('ignores key order and treats undefined as absent', () => {
    expect(sameJson({ a: 1, b: { c: [1, 2, { d: null }] } }, { b: { c: [1, 2, { d: null }] }, a: 1 })).toBe(
      true,
    );
    expect(sameJson({ a: 1, b: undefined }, { a: 1 })).toBe(true);
  });

  it('tells real differences', () => {
    expect(sameJson({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameJson({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(sameJson({ a: [1] }, { a: { 0: 1 } })).toBe(false);
    expect(sameJson({ a: null }, { a: {} })).toBe(false);
    expect(sameJson({ a: null }, {})).toBe(false);
    expect(sameJson('x', 'y')).toBe(false);
  });
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { noteJustMade, takeJustMade } from '../../src/features/invitations/editor/just-made';

describe('the invitation just made', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is known once, and only by its own id', () => {
    noteJustMade('a');
    expect(takeJustMade('a')).toBe(true);
    expect(takeJustMade('a')).toBe(false);
    noteJustMade('a');
    expect(takeJustMade('b')).toBe(false);
    expect(takeJustMade('a')).toBe(false);
  });

  it('does without the browser’s storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => noteJustMade('a')).not.toThrow();
    expect(takeJustMade('a')).toBe(false);
  });
});

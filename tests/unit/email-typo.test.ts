import { describe, expect, it } from 'vitest';
import { suggestEmail } from '@/lib/email-typo';

describe('a mistyped mail provider', () => {
  it.each([
    ['dana@gamil.com', 'dana@gmail.com'],
    ['dana@jiml.com', 'dana@gmail.com'],
    ['dana@gmail.con', 'dana@gmail.com'],
    ['dana@gmail.co.il', 'dana@gmail.com'],
    ['dana@Gmial.com ', 'dana@gmail.com'],
    ['dana@hotmial.com', 'dana@hotmail.com'],
    ['dana@outlok.com', 'dana@outlook.com'],
    ['dana@walla.co.li', 'dana@walla.co.il'],
  ])('%s → %s', (typed, meant) => expect(suggestEmail(typed)).toBe(meant));

  it.each([
    'dana@gmail.com',
    'dana@mail.com',
    'dana@ymail.com',
    'dana@ml.com',
    'dana@yahoo.co.il',
    'dana@outlook.co.il',
    'dana@badooks.com',
    'dana@example.com',
    'dana',
    'dana@',
    '@gamil.com',
  ])('%s is left alone', (typed) => expect(suggestEmail(typed)).toBeNull());
});

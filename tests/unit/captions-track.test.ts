import { describe, expect, it } from 'vitest';
import { parseVtt, toVtt } from '@/features/invitations/lib/captions';
import { CAPTION_LINE, raisedVtt } from '@/features/invitations/renderer/CaptionsTrack.client';

// The guest page's video captions sit a little above the video's bottom edge (M38): a full-bleed hero
// keeps its scroll-down arrow at the bottom center, and the words were under it.

describe('the captions on the guest’s page', () => {
  const vtt = toVtt([
    { start: 0, end: 4, text: 'ברוכים הבאים לחתונה' },
    { start: 4, end: 5.5, text: 'מחכים לראות אתכם\nבשמחה' },
  ]);

  it('every cue is raised to the fourth line up; the words and times stay as they were', () => {
    const raised = raisedVtt(vtt);
    expect(CAPTION_LINE).toBe(-4);
    expect(raised).toBe(
      'WEBVTT\n\n00:00.000 --> 00:04.000 line:-4\nברוכים הבאים לחתונה\n\n' +
        '00:04.000 --> 00:05.500 line:-4\nמחכים לראות אתכם\nבשמחה\n',
    );
    expect(parseVtt(raised)).toEqual(parseVtt(vtt));
  });

  it('keeps a cue’s own settings, and its own line when it has one', () => {
    const own = 'WEBVTT\n\n00:01.000 --> 00:02.000 align:start\nא\n\n00:02.000 --> 00:03.000 line:0\nב\n';
    expect(raisedVtt(own)).toBe(
      'WEBVTT\n\n00:01.000 --> 00:02.000 align:start line:-4\nא\n\n00:02.000 --> 00:03.000 line:0\nב\n',
    );
    // a line of words with an arrow in it is not a timing line
    expect(raisedVtt('WEBVTT\n\n00:01.000 --> 00:02.000\nא --> ב\n')).toBe(
      'WEBVTT\n\n00:01.000 --> 00:02.000 line:-4\nא --> ב\n',
    );
  });
});

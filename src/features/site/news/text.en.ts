import type { NewsDict } from './text.he';

/** The home page's "what's new" section — English. */
export const newsEn: NewsDict = {
  eyebrow: 'New in Badook',
  title: 'An event like you’ve never seen',
  subtitle:
    'Three new things that bring you order before the event, and your guests an experience on the day.',
  plan: 'Included in {plan}',
  cta: 'What each plan includes',
  items: {
    seating: {
      name: 'Seating with AI',
      title: 'Seating your guests has never been this simple',
      body: 'Write who sits with whom, in your own words. The AI understands, and the system seats everyone.',
      points: [
        'Every family sits together',
        'Nothing changes without your approval',
        'Or drag guests between tables',
      ],
    },
    gallery: {
      name: 'Your event’s Instagram',
      title: 'Your event gets an Instagram of its own',
      body: 'Guests scan a QR code, share stories, photos and videos, and like each other’s. All in the event’s private gallery.',
      points: [
        'No app and no sign-up',
        'Photos arrive during the event',
        'Only people with your link get in',
      ],
    },
    way: {
      name: 'Directions to the table',
      title: 'No guest wanders the hall looking for a table',
      body: 'Each guest gets a personal link with their table number and a map of the hall, the way from the entrance already drawn.',
      points: [
        'The map turns with the phone',
        'Saved on the phone, even with no signal',
        'In your invitation’s languages',
      ],
    },
  },
  scenes: {
    ask: 'Grandma near the stage, the army friends together, uncle Moshe not with aunt Rachel',
    rules: ['Grandma · near the stage', 'Army friends · together', 'Moshe and Rachel · apart'],
    seated: 'All seated: 48 guests, 6 tables',
    stage: 'Stage',
    floor: 'Dance floor',
    grandma: 'Grandma',
    moshe: 'Moshe',
    rachel: 'Rachel',
    army: 'Army',
    event: 'Noa & Itay',
    you: 'Your story',
    people: ['Dana', 'Yossi', 'Michal'],
    likes: 'likes',
    caption: 'What a night!',
    scan: 'Scan and share',
    hello: 'Hello Dana',
    table: 'Your table',
    here: 'You are here',
    distance: '18 m from the entrance',
  },
};

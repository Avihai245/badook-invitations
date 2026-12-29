import type { PricingDict } from './pricing.he';

/** The pricing section's explanations and its comparison table — English. */
export const pricingEn: PricingDict = {
  plus: { pro: 'Everything in Free, plus:', business: 'Everything in Pro, plus:' },
  features: {
    create: {
      title: 'Create an invitation with AI',
      body: 'Describe your event in a few words, and the invitation is built for you with the names, date and place.',
    },
    edit: {
      title: 'Edit in your own words',
      body: 'Write what to change, like “a more festive opening”, see the change and approve it.',
    },
    seating_auto: {
      title: 'Seating with AI',
      body: 'Write who sits with whom, and the system seats everyone. Or drag guests to tables on a map of the hall.',
    },
    seating_guide: {
      title: 'Directions to the table',
      body: 'Each guest gets their table number on their phone, and a map with the way there from the entrance.',
    },
    planning: {
      title: 'Event planning',
      body: 'Tasks with dates, a budget and vendors, all in one place.',
    },
    analytics: {
      title: 'Insights',
      body: 'See how many guests opened the invitation and how many replied.',
    },
    live_gallery: {
      title: 'Your event’s own Instagram',
      body: 'A private live gallery: guests scan a QR code, share stories, photos and videos, and like each other’s. No app.',
    },
    album: {
      title: 'Album after the event',
      body: 'The next morning, the gallery’s photos arrange themselves into a designed album with a link to share.',
    },
    checkin: {
      title: 'Entrance check-in',
      body: 'Scan a code or search a name at the door, and see live who arrived and which tables are full.',
    },
    projector: {
      title: 'Hall screen',
      body: 'Your guests’ photos play on a screen or TV in the hall, with new ones arriving within seconds.',
    },
    auto_reel: {
      title: 'Moments film',
      body: 'A short film of up to 90 seconds from the gallery’s photos and videos, cut to the beat of the song.',
    },
    ai_photos: {
      title: 'AI photos with the hosts',
      body: 'A guest who didn’t get a photo with you creates one together with AI, in a style they choose.',
    },
  },
  packs: 'Need more WhatsApp messages? Add a one-time pack: {packs}.',
  packItem: '{n} messages for {price}',
  compare: {
    title: 'Badook next to other services',
    subtitle: 'The same event, the same messages, side by side.',
    event: 'An event with {phones} phone numbers: an invitation and two reminders on WhatsApp',
    ours: 'With Badook',
    oursNote: 'One month of Pro at {plan}, plus message packs at {packs}',
    others: 'With other services',
    othersNote: 'per event, from their price lists',
    range: '{low} to {high}',
    caption: 'What Badook has and what other RSVP services have',
    feature: 'What you get',
    othersColumn: 'Others',
    has: { yes: 'Yes', some: 'Some', none: 'Not found' },
    only: 'Advanced',
    rows: {
      rsvp: 'Invitation and RSVPs',
      seating: 'Seating',
      seating_auto: 'Seating with AI',
      planning: 'Tasks, budget and vendors',
      create: 'Creating an invitation with AI',
      live_gallery: 'Your event’s own Instagram: a live guest gallery',
      checkin: 'Entrance check-in',
      edit: 'Editing the invitation in words',
      seating_guide: 'Personal directions to the table, with a map',
      projector: 'Guests’ photos on a hall screen',
      auto_reel: 'Moments film cut to the song',
      ai_photos: 'AI photos with the hosts',
    },
    note: 'Based on what seven Israeli RSVP services published on their websites, {date}. “Not found” means the pages we checked didn’t mention it. Our price is for one month and {messages} messages; each further month of Pro is added to it. What is marked Business comes with the Business plan, {business} a month. The comparison leaves out phone calls to guests, which some services offer and we don’t. Prices and offers may change.',
    date: 'December 2026',
  },
};

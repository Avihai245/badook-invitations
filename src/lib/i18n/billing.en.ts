import type { billingHe } from './billing.he';
import { upsellEn } from './upsell.en';

/** The billing screen (/app/billing) and the upgrade prompts — English. */
export const billingEn: typeof billingHe = {
  metaTitle: 'Plan & billing',
  title: 'Plan & billing',
  subtitle: 'Your plan, credits for WhatsApp messages, and your payment history.',
  /** before any purchase: what it is subject to (consumer protection: the terms before a distance sale) */
  terms: {
    before: 'Every purchase is subject to the ',
    terms: 'terms of use',
    middle: ', including ',
    cancel: 'cancelling and refunds',
    after: '.',
  },
  current: 'Your plan',
  status: {
    active: 'Renews on {date}',
    activeFree: 'Free, with no time limit',
    canceled: 'Canceled: active until {date}, then free',
    past_due: 'The last charge didn’t go through. Try again or update your payment method by {date}.',
    admin: 'Admin account: everything is open',
    gift: 'A gift from the Badook team until {date} (inclusive), with no charge. Then the account moves to the free plan.',
  },
  usageTitle: 'Your usage',
  usage: {
    invitations: 'Active invitations',
    of: '{used} of {limit}',
    unlimited: '{used} (unlimited)',
    guests: 'Guests per invitation',
    credits: 'WhatsApp credits',
    creditsHint: 'Each message from the official number = one credit',
  },
  plans: 'Plans',
  discount: {
    title: '{percent}% off the plans',
    sources: {
      'partner:badook-events': 'Courtesy of Badook Events',
      admin: 'From the Badook team',
    } as Record<string, string>,
    until: 'For purchases until {date}',
    noEnd: 'No end date',
    body: 'The prices here already include the discount. A plan bought with it keeps renewing every month at the same price, until it is canceled or replaced.',
    listPrice: 'Instead of {price}',
    yourPrice: 'Your monthly price: {price}',
  },
  choose: {
    pro: 'Upgrade to Pro',
    business: 'Upgrade to Business',
    switchPro: 'Switch to Pro',
    switchBusiness: 'Switch to Business',
    retry: 'Pay again',
    renewPro: 'Renew Pro (new payment)',
    renewBusiness: 'Renew Business (new payment)',
  },
  toFree: 'Move to Free',
  cancel: {
    button: 'Cancel subscription',
    title: 'Cancel your subscription?',
    body: 'There will be no more charges. Your plan stays active until {date}, then your account moves to the free plan. Published invitations keep working.',
    confirm: 'Cancel subscription',
    keep: 'Keep my plan',
    done: 'Your subscription was canceled. The plan is active until {date}.',
    bodyNow:
      'There will be no more charges. The last charge didn’t go through, so your account moves to the free plan right away. Published invitations keep working.',
    doneNow: 'Your subscription was canceled. Your account is on the free plan.',
  },
  memories: {
    name: 'Keeping the memories',
    title: 'Keep the memories of your event?',
    cardTitle: 'Your event’s Instagram can stay open',
    body: 'When your plan ends, on {date}, your event’s Instagram closes for guests. You can keep it open without paying for the whole plan.',
    closed:
      'Your plan has ended and your event’s Instagram is closed for guests. You can open it again without paying for the whole plan.',
    points: [
      'Every photo and video stays open for you and your guests, at the same link',
      'The event’s album stays open too, with photo downloads',
      'View only: no new photos can be uploaded',
      'Open for as long as this subscription runs; stop it whenever you like',
    ],
    either:
      'Either way your current subscription is canceled, and the plan stays active until {date}. Without keeping the memories your photos are not deleted: they stay on your gallery screen.',
    keep: 'Keep the memories for {price} a month',
    decline: 'Cancel without keeping',
    item: 'One photo or video',
    items: '{n} photos and videos',
    more: 'And {n} more events',
    untitled: 'Your event',
    active: 'Your event’s Instagram is open to view. {price} a month, next charge on {date}.',
    pastDue:
      'The last charge didn’t go through. Update your card under “Card and invoices” so your event’s Instagram doesn’t close.',
    canceled: 'There will be no more charges. Your event’s Instagram is open until {date}.',
    stop: 'Stop keeping',
    switchTitle: 'Confirm keeping the memories',
    firstCharge: 'Nothing is charged today. The first charge is on {date}, to your saved card.',
    confirm: 'Confirm',
    done: 'Your memories are kept. Your event’s Instagram stays open.',
    stopTitle: 'Stop keeping the memories?',
    stopBody:
      'There will be no more charges. Your event’s Instagram stays open until {date}, then closes for guests. The photos are not deleted.',
    stopBodyNow:
      'There will be no more charges. The last charge didn’t go through, so your event’s Instagram closes for guests right away. The photos are not deleted.',
    stopKeep: 'Keep them',
    stopped: 'Stopped. There will be no more charges.',
  },
  packs: {
    title: 'Credits for WhatsApp messages',
    subtitle: 'For sending the invitation from the official number. One-time purchase; credits don’t expire.',
    count: '{n} messages',
    per: '{price} per message',
    buy: 'Buy',
    needPlan:
      'Sending invitations and reminders from the official number comes with Pro and Business, so message packs can be bought after an upgrade. Pro already includes {n} messages a month.',
    seePlans: 'See the plans',
  },
  returned: {
    success: 'Payment received, thank you! Your plan and credits are updated.',
    pending:
      'The payment is still being confirmed. It usually takes a few seconds; this page updates by itself.',
    failure: 'The payment didn’t go through. You can try again, with the same card or another.',
    cancel: 'The payment was canceled. You were not charged.',
  },
  off: 'Online payment isn’t enabled yet. To upgrade or buy credits, write to us and we’ll take care of it right away.',
  contact: 'Contact us',
  history: {
    title: 'History',
    payments: 'Payments',
    credits: 'Credit movements',
    none: 'No payments yet.',
    noCredits: 'No credit movements yet.',
    renewal: 'Monthly renewal',
    invoice: 'Invoice',
    invoiceOf: 'Invoice: {item}, {date} (PDF, opens in a new tab)',
    date: 'Date',
    item: 'Item',
    amount: 'Amount',
    status: 'Status',
    statuses: { paid: 'Paid', failed: 'Failed', canceled: 'Canceled', pending: 'Pending', gift: 'Gift' },
    reasons: {
      purchase: 'Purchase',
      plan_grant: 'Monthly plan credits',
      whatsapp_send: 'WhatsApp message',
      whatsapp_refund: 'Refund for an unsent message',
      admin: 'Manual update',
      support: 'Added by the Badook team',
      support_removed: 'Removed by the Badook team',
    },
  },
  pass: {
    name: 'One event',
    blurb: 'For a wedding, a bar mitzvah or any single event',
    once: 'one payment',
    plus: 'Everything in Pro, for one event:',
    lines: {
      once: 'One payment for the whole event, no subscription',
      guests: 'Up to {n} guests',
      credits: '{n} WhatsApp messages from the official number',
      rsvp: 'RSVPs, with export to Excel',
      premium: 'Every design, without “Made with Badook”',
      tools: 'Seating, event planning and insights',
      ai: 'Create and edit with AI, live gallery and album',
      until: 'Open until {days} days after the event',
    },
    cta: 'Create an invitation to start',
    choose: 'Which event?',
    unnamed: 'An event with no names yet',
    noDate: 'no date',
    buy: 'Buy for this event',
    help: 'Opens a secure payment page. You pay once, and the package opens for the event you chose right after the payment.',
    noEvent: 'Create an invitation first, then buy its package.',
    create: 'Create an invitation',
    active: 'Package for one event: {event}',
    until: 'Everything in Pro is open for this event until {date} (inclusive).',
    notice: 'This event has its own package: everything in Pro is open until {date} (inclusive).',
    review: {
      forEvent: 'For: {event}.',
      once: 'You pay once. There is no subscription and no further charge.',
      until:
        'The package is open until {days} days after the event, and no more than {months} months from the purchase. If the event is postponed before it takes place, the package moves with its date.',
      after:
        'When it ends the invitation and the replies stay, and the event goes back to what the account’s plan includes.',
      price: '{product}: {price}, VAT included. One payment.',
      priceNoVat: '{product}: {price}. One payment.',
      running: 'The subscription you canceled stays active until {date} and won’t charge you again.',
    },
  },
  products: {
    pro: 'Pro plan (monthly)',
    business: 'Business plan (monthly)',
    memories: 'Keeping the memories (monthly)',
    event: 'Package for one event',
    credits_100: '100 WhatsApp messages',
    credits_300: '300 WhatsApp messages',
    credits_1000: '1,000 WhatsApp messages',
  },
  errors: {
    already: 'That’s already your plan.',
    memories_changed:
      'Your subscription has changed since this page was opened. Please look at the options again.',
    event_not_offered: 'The package can’t be bought for this event. Refresh the page and choose an event.',
    needs_plan:
      'Sending invitations from the official number needs Pro or Business. You can buy messages after an upgrade.',
    not_configured: 'Online payment isn’t enabled yet.',
    provider_unavailable:
      'The payment company’s page isn’t available right now. Let us know and we’ll fix it, or try again later.',
    server: 'Something went wrong. Please try again in a moment.',
    terms_not_accepted: 'To pay, please accept the terms. Tick the box and try again.',
  },
  review: {
    title: 'Before you pay',
    price: '{product}: {price} per month, VAT included.',
    renews: 'The plan renews automatically every month on the same date until you cancel.',
    cancel:
      'To cancel: {where} → {button}. Cancelling takes effect immediately and stops future charges; the plan stays active until the end of the period you paid for.',
    /** through Stripe no VAT is added or included */
    renewsMemories: 'The payment renews automatically every month, on the same date, until you stop it.',
    cancelMemories:
      'How to stop: {where} → {button}. It stops the next charges at once, and your event’s Instagram stays open until the end of the paid period.',
    priceNoVat: '{product}: {price} a month.',
    packNoVat: '{product}: {price}. Paid once; the credits don’t expire.',
    pack: '{product}: {price}, VAT included. A one-time purchase; credits do not expire.',
    read: 'You can read:',
    terms: 'Terms of use',
    refunds: 'Refund and cancellation policy',
    privacy: 'Privacy policy',
    newTab: '(opens in a new tab)',
    accept: 'I have read and accept the Terms, the Refund and cancellation policy and the Privacy policy.',
    required: 'To continue to payment, please tick the box.',
    continue: 'Continue to payment',
    back: 'Back',
  },
  going: 'Going to payment…',
  secure: 'You pay on PayPlus’s secure page. Card details never reach us.',
  /** Stripe's payment page and its customer portal */
  stripe: {
    secure: 'You pay in shekels on Stripe’s secure page. Card details never reach us.',
    test: 'Stripe test mode: no card is charged. Only the platform’s admins see this.',
    card: 'Card and invoices',
    cardHelp:
      'Opens Stripe’s secure page: change the card your plan renews with, and see the monthly charges’ invoices.',
  },
  help: {
    choose:
      'Opens a secure payment page. The plan starts right after payment and renews every month until you cancel.',
    cancel: 'Stops the monthly charges. The plan stays until the end of the paid period.',
    buy: 'Buys a one-time pack of credits for sending on WhatsApp from the official number.',
    toFree:
      'Stops the monthly charges, like canceling: the paid plan stays until the end of the period you paid for, then the account moves to the free plan. Published invitations keep working.',
    retry:
      'Pays for the plan again, with another card if you like. The new payment replaces the monthly charge that failed.',
    renew:
      'Your subscription is canceled, with no more charges. To keep the plan, pay again: you are charged today, the plan renews every month from today, and its monthly credits are added at once. Days left in the canceled period are not carried over.',
    usage:
      'The cards under your plan: how many invitations are active out of what the plan allows (archiving one frees a place), how many guests each invitation’s list can have, and how many credits are left for sending on WhatsApp (one message = one credit).',
    history:
      'Payments: every purchase and monthly charge, with its amount, status and invoice to download. Credit movements: credits added (purchases, the plan’s monthly credits) and used (messages you sent, refunds for messages that weren’t sent).',
  },
  disabled: {
    off: 'These buttons work once online payment is enabled. Until then, write to us to upgrade or buy credits.',
  },
  test: {
    title: 'Test payment page',
    body: 'This is a test environment: no card is charged.',
    pay: 'Pay (test)',
    fail: 'Fail (test)',
  },
  upgrade: {
    planLimitTitle: 'You’ve reached your plan’s invitations',
    guestsTitle: 'You’ve reached your plan’s guest limit',
    planLimitBody: {
      one: 'Your plan allows 1 active invitation at a time. Archive an old one, or upgrade to create more.',
      other:
        'Your plan allows {n} active invitations at a time. Archive an old one, or upgrade to create more.',
    },
    premiumTitle: 'A premium design',
    premiumBody: 'This design is included in Pro and Business. Keep editing, and publish after upgrading.',
    sceneTitle: 'An animated invitation',
    sceneBody:
      'An invitation whose background moves as guests scroll is part of Pro and Business. Keep editing and previewing it, and publish after upgrading — or turn off “The background moves as you scroll” (Design → Style & motion).',
    brandingTitle: 'The credit at the bottom',
    brandingBody:
      'Removing “Made with Badook” is part of Pro and Business. Turn the credit back on in the closing section, or upgrade.',
    guestsBody: 'Your plan allows up to {max} guests per invitation. Upgrade to add more.',
    cta: 'See plans',
    later: 'Not now',
    planNames: { free: 'Free', pro: 'Pro', business: 'Business' },
    to: 'Upgrade to {plan}',
  },
  aiUpsell: upsellEn,
};

import type { billingHe } from './billing.he';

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
  packs: {
    title: 'Credits for WhatsApp messages',
    subtitle: 'For sending the invitation from the official number. One-time purchase; credits don’t expire.',
    count: '{n} messages',
    per: '{price} per message',
    buy: 'Buy',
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
  products: {
    pro: 'Pro plan (monthly)',
    business: 'Business plan (monthly)',
    credits_100: '100 WhatsApp messages',
    credits_300: '300 WhatsApp messages',
    credits_1000: '1,000 WhatsApp messages',
  },
  errors: {
    already: 'That’s already your plan.',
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
  pay: {
    title: 'Secure payment',
    body: '{product}: {price}. Type your card details in Tranzila’s secure form; the charge is made right after.',
    frame: 'Tranzila’s payment form',
    secure: 'Payments are secured by Tranzila. Card details never reach us.',
  },
  secure: 'You pay on PayPlus’s secure page. Card details never reach us.',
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
      'Payments: every purchase and monthly charge, with its amount and status. Credit movements: credits added (purchases, the plan’s monthly credits) and used (messages you sent, refunds for messages that weren’t sent).',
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
  aiUpsell: {
    needs: 'This is part of the {plan} plan. Upgrade your plan to use it.',
    back: 'Back',
    agent: {
      title: 'A smart agent that does the work for you',
      body: 'Tell it what you need in plain words, and it gets it done.',
      points: [
        'Builds and designs your invitation from a short chat',
        'Adds and updates guests, from a file too',
        'Arranges tables and prepares messages. Nothing is sent without your approval',
      ],
    },
    create: {
      title: 'One click, and the AI builds your invitation',
      body: 'Tell it about your event, and it prepares the invitation on the design you picked.',
      points: [
        'Write everything in one message, or answer a few short questions',
        'The names, date, place and texts go into place by themselves',
        'You get an invitation that’s ready to look over and publish',
      ],
    },
    edit: {
      title: 'Write what to change, and the invitation updates',
      body: 'No looking for where each thing is changed in the editor.',
      points: [
        '“Make the opening more festive”, “Move the ceremony to 19:30”, “Switch to shades of green”',
        'See what will change first, and approve it with a click',
        'Don’t like it? One undo brings everything back',
      ],
    },
    planning: {
      title: 'All your event planning in one place',
      body: 'Tasks, budget, vendors and ideas, arranged by your event’s date.',
      points: [
        'A ready task list for your type of event, with due dates',
        'A budget that shows what you committed, what you paid and what’s left',
        'Compare vendors’ quotes, and get a weekly email reminder',
      ],
    },
    seating: {
      title: 'Seat your guests without the headache',
      body: 'The hall map beside your guest list, so you see at once who has no seat yet.',
      points: [
        'Ready-made halls, with tables for your number of guests',
        'Drag guests to a table, or let auto-seating place everyone',
        'Print, export to Excel and send each guest their table number',
      ],
    },
    insights: {
      title: 'See how guests use your invitation',
      body: 'How many opened it, read to the end and replied.',
      points: [
        'Where they came from: a personal link, the shared link or a QR code',
        'A chart by day, language and device',
        'Counting starts after you upgrade',
      ],
    },
  },
};

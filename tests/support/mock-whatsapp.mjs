// Stand-ins for outside APIs in end-to-end tests.
//
// The WhatsApp Cloud API (graph.facebook.com): accepts template messages, answers like Meta does, and
// remembers them (GET /__sent) so tests can check what went out. A number ending in 0000 isn't on
// WhatsApp (error 131026, not retried); one ending in 9999 hits the rate limit (130429) every time.
//
// The Anthropic Messages API (POST /v1/messages, streamed): answers the support assistant's questions
// with canned text, and remembers each request (GET /__ai) so tests can check what was sent. A question
// with "ארוכה" / "long" streams slowly (to stop it midway); one with "נפילה" / "crash" fails (overloaded).
//
// The live gallery's automatic check (POST /v1/messages with a photo, not streamed): answers JSON
// scores like the real model would, and remembers each request apart (GET /__ai/gallery). A square
// photo counts as suspicious (nsfw 0.62: held for the host), any other as fine — so tests can choose.
//
// The invitation's machine translation (POST /v1/messages, not streamed, the translation prompt):
// answers every text as "[<language code>] <text>" — placeholders and glossary words kept — and
// remembers each request (GET /__ai/translate).
//
// WhatsApp templates in languages Meta hasn't approved (MOCK_WHATSAPP_LANGS, e.g. "he,en,ru"; empty:
// all) answer error 132001, like Meta does.
//
// "Design it for me" (POST /v1/messages whose system prompt is the art director's, with the photos):
// answers three concepts on the first templates of the catalog it was sent, and remembers each request
// without the photos (GET /__ai/art). A mood with "crash" / "נפילה" fails (overloaded) and one with
// "garbage" / "זבל" answers something that isn't JSON — the app then composes the concepts itself.
//
// Event planning (POST /v1/messages, not streamed, the planning prompts — features/planning/server/ai.ts):
// a description answers a draft plan (a dozen tasks around the date and a budget split to 100%), a note
// answers a one-line summary and two next steps; a description with "crash" / "נפילה" fails (overloaded)
// and one with "garbage" / "זבל" answers something that isn't JSON. Each request is remembered
// (GET /__ai/planning).
//
// The smart agent (POST /v1/messages, not streamed, a `system` LIST whose first text opens with the
// agent's prompts — features/agent/model/prompt.ts): a small reader of the phrases the tests write
// (answerAgent), answering the whole JSON of the profile's schema. Each request is remembered
// (GET /__ai/agent). "נפילה" / "crash" fails (overloaded); "לאט" / "slow" answers after a few seconds.
//
// Seating rules in words (POST /v1/messages, the seating prompt — features/seating/words.ts): each
// comma-separated wish is matched to the units whose name (or group) it mentions — "near the stage" /
// "ליד הבמה" a zone wish, "not" / "לא" apart, else together; a wish that names nobody comes back as
// unclear. Each request is remembered (GET /__ai/seating).
import { createServer } from 'node:http';
import sharp from 'sharp';

const port = Number(process.env.MOCK_WHATSAPP_PORT || 54340);
const token = process.env.MOCK_WHATSAPP_TOKEN || 'e2e-whatsapp-token';
const aiKey = process.env.MOCK_AI_KEY || 'e2e-anthropic-key';
const approvedLangs = (process.env.MOCK_WHATSAPP_LANGS || '')
  .split(',')
  .map((l) => l.trim())
  .filter(Boolean);
const sent = [];
const aiRequests = [];
const galleryAiRequests = [];
const translateRequests = [];
const artAiRequests = [];
const planningAiRequests = [];
const seatingAiRequests = [];
const arrangeAiRequests = [];
const assistAiRequests = [];
let n = 0;

const ANSWERS = [
  {
    match: /אקסל|excel/i,
    text: [
      'בשמחה! כך מעלים רשימת מוזמנים:',
      '1. פותחים את ההזמנה ובוחרים **מוזמנים**.',
      '2. לוחצים על "ייבוא מקובץ" ובוחרים את קובץ האקסל.',
      '3. בודקים שהעמודות של השם והטלפון זוהו, ולוחצים על ייבוא.',
      '',
      'אם משהו לא מסתדר, כתבו לנו: /contact',
      'ולא ללחוץ על זה: https://evil.example/login',
    ].join('\n'),
  },
  { match: /מתכון|recipe/i, text: 'אני יכול לעזור רק בנושאים של Badook. רוצים עזרה עם ההזמנה שלכם?' },
  {
    match: /קישור לרשימת המוזמנים|guest list link/i,
    text: 'בשמחה, הנה הקישור: [רשימת האורחים](/app/invitations/:id/guests)',
  },
  {
    match: /עיצוב מתאים לחתונה|wedding design/i,
    text: 'לחתונה מתאים מאוד העיצוב [סהר בורדו](/app/invitations/new?template=sahar-bordeaux): אלגנטי וקלאסי.',
  },
  {
    // reproduces a real reported failure: the model named the screen but still wrote its raw technical
    // path in parentheses (twice) instead of a markdown link — SupportChat.client.tsx's
    // linkifyLabeledPaths() safety net must turn both into real links despite the bad model output.
    match: /סידור שולחנות|seating/i,
    text: [
      'ב-סידור שולחנות (/app/invitations/:id/seating) עושים את זה ככה:',
      '1. פותחים את הלשונית ומעלים או בוחרים את מפת האולם.',
      '2. מוסיפים שולחנות למפה.',
      '3. גוררים כל משפחה מהרשימה לשולחן המתאים.',
      'אפשר גם:',
      '* ללחוץ על שולחן כדי לערוך אותו.',
      '* לנעול שולחנות שלא רוצים להזיז.',
      '* להשתמש ב-סידור אוטומטי (/app/invitations/:id/seating) אם רוצים שהמערכת תנסה לסדר לבד.',
      'המשפחה נשארת יחד בשולחן אחד, לא מפצלים אותה.',
    ].join('\n'),
  },
  {
    match: /ארוכה|long/i,
    text: Array.from({ length: 60 }, (_, i) => `זו שורה מספר ${i + 1} בתשובה ארוכה.`).join('\n'),
    slow: true,
  },
];

/**
 * The agent chat (features/agent-exec) on OpenAI's key: a scripted host conversation, read from the
 * host's last words and the tools already called since them —
 *   "…תכלת…"  get_invitation, then set_section_colors (the first section's background) and a reply;
 *   "תוסיף…" add_guests (דנה כהן) and a reply;
 *   "תמחק…"  list_guests, then delete_guests (a card for the host to confirm);
 *   anything else, the app's note included: a short reply.
 */
const agentChatRequests = [];
let agentChatCall = 0;
function answerAgentChat(res, body) {
  agentChatRequests.push(body);
  const messages = body?.messages ?? [];
  let last = -1;
  messages.forEach((m, i) => {
    if (m.role === 'user') last = i;
  });
  const lastSaid = last >= 0 ? textOf(messages[last].content) : '';
  // the studio's hand-off note: carry on with the host's own words from the bubble
  const handedOff = lastSaid.startsWith('[note from the app] The studio is open now');
  const hostSaid = handedOff
    ? [...messages.slice(0, last)]
        .reverse()
        .filter((m) => m.role === 'user')
        .map((m) => textOf(m.content))
        .find((t) => !t.startsWith('[note from the app]'))
    : null;
  const said = handedOff ? (hostSaid ?? '').replace('chat: bubble', 'chat: studio') : lastSaid;
  const event = [...messages]
    .reverse()
    .map((m) => /event in view: ([0-9a-f-]{36})/.exec(textOf(m.content))?.[1])
    .find(Boolean);
  const since = messages.slice(last + 1);
  const called = new Set(since.flatMap((m) => (m.tool_calls ?? []).map((c) => c.function.name)));
  const resultOf = (name) => {
    const call = since.flatMap((m) => m.tool_calls ?? []).find((c) => c.function.name === name);
    const out = call && since.find((m) => m.role === 'tool' && m.tool_call_id === call.id);
    try {
      return out ? JSON.parse(textOf(out.content)) : null;
    } catch {
      return null;
    }
  };
  const call = (name, args) => reply(null, [{ name, args }]);
  const reply = (content, calls = []) =>
    json(res, 200, {
      id: `chatcmpl-e2e-${++agentChatCall}`,
      object: 'chat.completion',
      model: body.model,
      choices: [
        {
          index: 0,
          finish_reason: calls.length ? 'tool_calls' : 'stop',
          message: {
            role: 'assistant',
            content,
            ...(calls.length
              ? {
                  tool_calls: calls.map((c, i) => ({
                    id: `call_e2e_${agentChatCall}_${i}`,
                    type: 'function',
                    function: { name: c.name, arguments: JSON.stringify(c.args) },
                  })),
                }
              : {}),
          },
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });
  // the bubble only asks: a change opens the studio (open_studio), and the studio's note carries it on
  if (said.includes('chat: bubble') && !said.includes('?')) {
    if (!called.has('open_studio')) return call('open_studio', event ? { invitationId: event } : {});
    return reply('פותח לך את הסטודיו, שם אעשה את זה וההזמנה תהיה לידי.');
  }
  // designs as posters, then the host's tap
  if (said.includes('עיצובים')) {
    // a page of six, as a model may ask; the "more" tile's reply names where the next page starts
    const from = Number(/offset (\d+)/.exec(said)?.[1] ?? 0);
    if (!called.has('list_templates'))
      return call('list_templates', { invitationId: event, limit: 6, ...(from ? { offset: from } : {}) });
    return reply('הנה עיצובים שמתאימים לאירוע. בחרו אחד ואלביש עליו את ההזמנה.');
  }
  const picked = /העיצוב "[^"]*" \(([a-z0-9-]+)\)/.exec(said)?.[1];
  if (picked) {
    if (!called.has('change_template'))
      return call('change_template', { invitationId: event, templateId: picked });
    return reply('החלפתי את העיצוב. כל התוכן שלכם עבר אליו.');
  }
  if (said.includes('אנימציה')) {
    if (!called.has('set_motion')) return call('set_motion', { invitationId: event, style: 'gentle' });
    return reply('הוספתי אנימציה עדינה לכל ההזמנה.');
  }
  if (said.includes('תכלת')) {
    if (!called.has('get_invitation')) return call('get_invitation', { invitationId: event });
    if (!called.has('set_section_colors')) {
      const outline = resultOf('get_invitation')?.outline ?? [];
      return call('set_section_colors', {
        invitationId: event,
        section: outline[0]?.id ?? 'missing',
        colors: { bg: '#cde9f7' },
        summary: 'אזור הפתיחה ברקע תכלת',
      });
    }
    return reply('צבעתי את הרקע של אזור הפתיחה בתכלת. אם לא מתאים, אפשר לבטל.');
  }
  if (said.includes('תוסיף')) {
    if (!called.has('add_guests'))
      return call('add_guests', {
        invitationId: event,
        guests: [{ name: 'דנה כהן', phone: '050-1234567', partySize: 2 }],
      });
    return reply('הוספתי את דנה כהן לרשימה, לשני אנשים.');
  }
  if (said.includes('תמחק')) {
    if (!called.has('list_guests')) return call('list_guests', { invitationId: event, search: 'דנה' });
    if (!called.has('delete_guests')) {
      const guests = resultOf('list_guests')?.guests ?? [];
      return call('delete_guests', { invitationId: event, guestIds: guests.map((g) => g.id).slice(0, 1) });
    }
    return reply('הכנתי את המחיקה לאישור שלך.');
  }
  return reply('בוצע.');
}

/**
 * OpenAI's Chat Completions (POST /v1/chat/completions): the smart agent on OpenAI's key — the same
 * reader as above, answered in OpenAI's shape. Anything else here is not expected: a 404.
 */
async function answerChatCompletions(req, res) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  let body = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // not JSON
  }
  const opening = textOf(body?.messages?.find((m) => m.role === 'system')?.content);
  if (opening.startsWith('You are the assistant inside')) return answerAgentChat(res, body);
  if (opening.startsWith('You run an event for its host')) return answerAgent(res, body, 'event', 'openai');
  if (opening.startsWith('You start a new event for its host'))
    return answerAgent(res, body, 'start', 'openai');
  // the tools that read the host's words (the editor's and the seating's): the Messages API's stand-ins
  // above, asked in their shape and answered back in OpenAI's
  const system = (body?.messages ?? []).filter((m) => m.role === 'system').map((m) => textOf(m.content));
  const handler = opening.startsWith('You help a host seat')
    ? answerSeating
    : opening.startsWith('You arrange the tables')
      ? answerArrange
      : opening.startsWith('You edit a digital invitation')
        ? answerAssist
        : null;
  if (!handler)
    return json(res, 404, { error: { message: 'Unknown request', type: 'invalid_request_error' } });
  const asMessages = {
    model: body.model,
    system: system[0],
    messages: body.messages.filter((m) => m.role !== 'system'),
    ...(body.response_format?.type === 'json_schema'
      ? {
          output_config: { format: { type: 'json_schema', schema: body.response_format.json_schema.schema } },
        }
      : {}),
  };
  let status = 200;
  const back = {
    get destroyed() {
      return res.destroyed;
    },
    writeHead(code) {
      status = code;
    },
    end(text) {
      const out = JSON.parse(String(text ?? '{}'));
      if (status !== 200)
        return json(res, status, {
          error: { message: out.error?.message ?? 'error', type: out.error?.type },
        });
      const content = (out.content ?? []).map((b) => (b.type === 'text' ? b.text : '')).join('');
      return json(res, 200, {
        id: `chatcmpl_e2e_${Date.now()}`,
        object: 'chat.completion',
        model: body.model,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content, refusal: null },
            finish_reason: out.stop_reason === 'max_tokens' ? 'length' : 'stop',
          },
        ],
      });
    },
  };
  return handler(back, asMessages);
}

async function answerAi(req, res) {
  if (req.headers['x-api-key'] !== aiKey)
    return json(res, 401, {
      type: 'error',
      error: { type: 'authentication_error', message: 'invalid x-api-key' },
    });
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw || '{}');
  const opening = Array.isArray(body.system) ? String(body.system[0]?.text ?? '') : '';
  if (opening.startsWith('You run an event for its host')) return answerAgent(res, body, 'event');
  if (opening.startsWith('You start a new event for its host')) return answerAgent(res, body, 'start');
  if (typeof body.system === 'string' && body.system.includes('art director')) return answerArt(res, body);
  if (typeof body.system === 'string' && body.system.startsWith('You help a host plan'))
    return answerPlanning(res, body);
  if (typeof body.system === 'string' && body.system.startsWith('You help a host seat'))
    return answerSeating(res, body);
  if (typeof body.system === 'string' && body.system.startsWith('You arrange the tables'))
    return answerArrange(res, body);
  if (typeof body.system === 'string' && body.system.startsWith('You edit a digital invitation'))
    return answerAssist(res, body);
  const photo = Array.isArray(body.messages?.[0]?.content)
    ? body.messages[0].content.find((c) => c?.type === 'image')
    : null;
  if (photo) return answerGalleryCheck(res, body, photo);
  if (
    typeof body.system === 'string' &&
    body.system.startsWith('You translate the texts of a digital invitation')
  )
    return answerTranslation(res, body);
  aiRequests.push({ headers: { version: req.headers['anthropic-version'] ?? null }, body });
  const question = String(body.messages?.at(-1)?.content ?? '');
  if (!body.stream || !Array.isArray(body.system) || body.messages?.at(-1)?.role !== 'user')
    return json(res, 400, {
      type: 'error',
      error: { type: 'invalid_request_error', message: 'bad request' },
    });
  if (/נפילה|crash/i.test(question))
    return json(res, 529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
  const found = ANSWERS.find((a) => a.match.test(question));
  const text = found?.text ?? `שאלה טובה! הנה מה שחשוב לדעת על "${question.slice(0, 40)}".`;
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send('message_start', { message: { id: `msg_e2e_${aiRequests.length}`, role: 'assistant', content: [] } });
  send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
  send('ping', {});
  // a few characters at a time, split anywhere (even inside a line)
  const step = found?.slow ? 12 : 9;
  for (let i = 0; i < text.length; i += step) {
    if (res.destroyed) return;
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: text.slice(i, i + step) } });
    await new Promise((r) => setTimeout(r, found?.slow ? 120 : 8));
  }
  send('content_block_stop', { index: 0 });
  send('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 42 } });
  send('message_stop', {});
  res.end();
}

/** A JPEG's width and height from its frame header (SOF). */
function jpegSize(bytes) {
  let p = 2;
  while (p + 9 < bytes.length && bytes[p] === 0xff) {
    const marker = bytes[p + 1];
    const length = bytes.readUInt16BE(p + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { height: bytes.readUInt16BE(p + 5), width: bytes.readUInt16BE(p + 7) };
    p += 2 + length;
  }
  return null;
}

function answerGalleryCheck(res, body, photo) {
  galleryAiRequests.push({
    model: body.model,
    system: body.system,
    structured: !!body.output_config?.format,
    mediaType: photo.source?.media_type,
    bytes: photo.source?.data ? Buffer.from(photo.source.data, 'base64').length : 0,
    text: body.messages[0].content.filter((c) => c.type === 'text').map((c) => c.text),
  });
  if (typeof body.system !== 'string' || !body.max_tokens || photo.source?.type !== 'base64')
    return json(res, 400, {
      type: 'error',
      error: { type: 'invalid_request_error', message: 'bad request' },
    });
  const size = jpegSize(Buffer.from(photo.source.data, 'base64'));
  const square = size && size.width === size.height;
  const scores = square
    ? { nsfw: 0.62, quality: 0.7, reason: 'test: a square photo counts as suspicious' }
    : { nsfw: 0.02, quality: 0.86, reason: 'happy guests at the event' };
  return json(res, 200, {
    id: `msg_e2e_gallery_${galleryAiRequests.length}`,
    type: 'message',
    role: 'assistant',
    model: body.model,
    content: [{ type: 'text', text: JSON.stringify(scores) }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 420, output_tokens: 30 },
  });
}

function answerSeating(res, body) {
  let task = null;
  try {
    task = JSON.parse(String(body.messages?.[0]?.content ?? ''));
  } catch {
    // not the expected request
  }
  seatingAiRequests.push({ model: body.model, structured: !!body.output_config?.format, task });
  const units = Array.isArray(task?.units) ? task.units : [];
  const out = { rules: [], zones: [], accessible: [], unclear: [] };
  for (const wish of String(task?.wishes ?? '').split(/[,،]/)) {
    const w = wish.trim();
    if (!w) continue;
    const words = w.split(/\s+/).filter((x) => x.length > 2);
    const named = units
      .filter((u) => words.some((x) => u.name.includes(x) || (u.group && u.group.includes(x))))
      .map((u) => u.ref);
    if (!named.length) out.unclear.push(w);
    else if (/במה|stage/i.test(w)) out.zones.push({ units: named, zone: 'stage', near: true });
    else if (/(^|\s)(לא|not)(\s|$)/i.test(w)) out.rules.push({ kind: 'apart', units: named, hard: true });
    else out.rules.push({ kind: 'together', units: named, hard: true });
  }
  return json(res, 200, {
    id: `msg_e2e_seating_${seatingAiRequests.length}`,
    type: 'message',
    role: 'assistant',
    model: body.model,
    content: [{ type: 'text', text: JSON.stringify(out) }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 500, output_tokens: 80 },
  });
}

/**
 * "Change the plan in words" (src/features/seating/arrange.ts): a small reader of the phrases the
 * tests write, clause by clause (split on commas) — add N tables (of M), name table N "X", clear /
 * delete table N, make table N a table of M, move table N next to table M (or the stage), seat <names>
 * at table N, "everyone" → auto.
 */
const agentAiRequests = [];

const textOf = (content) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((c) => (c?.type === 'text' ? String(c.text ?? '') : '')).join('\n\n')
      : '';

const NO_WHO = { refs: [], names: [], group: '', status: 'any' };
const AGENT_EVENT_TYPES = [
  [/חתונה|wedding/i, 'wedding'],
  [/אירוסין|engagement/i, 'engagement'],
  [/חינה|henna/i, 'henna'],
  [/בר מצוו?ה|bar mitzvah/i, 'bar_mitzvah'],
  [/בת מצוו?ה|bat mitzvah/i, 'bat_mitzvah'],
  [/ברית|brit/i, 'brit'],
  [/יום הולדת|birthday/i, 'birthday'],
];

/** The event chat's answer to the host's last words (every key of AGENT_EVENT_SCHEMA, always). */
function agentEventAnswer(host) {
  const out = {
    edit: '',
    seating: { instruction: '', auto: 'no', tables: 0, seats: 0 },
    addGuests: [],
    updateGuests: [],
    removeGuests: { ...NO_WHO },
    setAnswers: [],
    show: { list: 'none', who: { ...NO_WHO } },
    publish: false,
    screen: 'none',
    options: [],
    suggestions: [],
    reply: '',
  };
  const tables = host.match(/(\d+)\s*(?:שולחנות|tables)/i);
  const seats = host.match(/(?:של|of)\s*(\d+)/i);
  const add = host.match(
    /(?:הוסי(?:ף|פו)|להוסיף|add) את ([^,.\n]+?)(?:\s+(\[\[tel\d+\]\]))?(?:\s+(\d+) (?:אנשים|people))?\s*$/im,
  );
  const remove = host.match(/(?:הסי?רו?|להסיר|מחקו?|remove) את ([^,.\n]+)/i);
  const coming = host.match(/(?:סמנו?|mark) ש?(.+?) (לא )?(?:מגיעי?ם?|מגיעה|coming)/i);
  if (/שתי פעולות|two things/i.test(host)) {
    // two writes in one answer: the product keeps the first and says the second waits
    out.edit = 'כותרת החלק "ברוכים הבאים"';
    out.publish = true;
    out.reply = 'הכנתי את שני הדברים.';
  } else if (/בוצע|done already/i.test(host)) {
    // a model that claims it did something: the product says what is true instead
    out.publish = true;
    out.reply = 'פרסמתי את ההזמנה, הכל בוצע.';
  } else if (/מי לא ענה|who hasn.t answered/i.test(host)) {
    out.show = { list: 'guests', who: { ...NO_WHO, status: 'no_answer' } };
    out.reply = 'אלה המוזמנים שעוד לא ענו.';
    out.suggestions = ['איך שולחים תזכורת?'];
  } else if (/מי מגיע|who is coming/i.test(host)) {
    out.show = { list: 'guests', who: { ...NO_WHO, status: 'coming' } };
    out.reply = 'אלה המוזמנים שאישרו הגעה.';
  } else if (tables && /הוסי|להוסיף|add/i.test(host)) {
    out.seating.tables = Number(tables[1]);
    out.seating.seats = seats ? Number(seats[1]) : 10;
    out.reply = 'הכנתי את השולחנות לאישור.';
  } else if (/הושי?בו? את כולם|seat everyone/i.test(host)) {
    out.seating.auto = 'confirmed';
    out.reply = 'אפשר להושיב את כל מי שאישר הגעה.';
  } else if (/הושי?ב|להושיב|לפנות|seat |clear /i.test(host)) {
    out.seating.instruction = host;
    out.reply = 'הכנתי את השינוי בשולחנות לאישור.';
  } else if (add) {
    out.addGuests = [
      { name: add[1].trim(), phone: add[2] ?? '', partySize: add[3] ? Number(add[3]) : 0, group: '' },
    ];
    out.reply = 'הכנתי את המוזמן להוספה.';
  } else if (remove) {
    out.removeGuests = { ...NO_WHO, names: [remove[1].trim()] };
    out.reply = 'הכנתי את ההסרה לאישור.';
  } else if (coming) {
    out.setAnswers = [
      { who: { ...NO_WHO, names: [coming[1].trim()] }, answer: coming[2] ? 'declined' : 'coming', count: 0 },
    ];
    out.reply = 'הכנתי את העדכון לאישור.';
  } else if (/פרסמו?|לפרסם|publish/i.test(host)) {
    out.publish = true;
    out.reply = 'אפשר לפרסם את ההזמנה.';
  } else if (/שנו?[ ה]|לשנות|כותרת|הסתיר|change|title|hide/i.test(host)) {
    out.edit = host.replace(/^(?:שנו?|לשנות|change)\s+(?:את\s+)?/i, '');
    out.reply = 'הכנתי את השינוי לאישור.';
  } else if (/איך שולחים|how do i send/i.test(host)) {
    out.screen = 'guests_send';
    out.reply = 'שולחים את ההזמנה ממסך השליחה.';
  } else if (/שתי אפשרויות|options/i.test(host)) {
    out.reply = 'מה מתאים יותר?';
    out.options = ['מי לא ענה?', 'לפרסם את ההזמנה'];
  } else {
    out.reply = 'אפשר לעזור עם ההזמנה, המוזמנים והשולחנות. מה תרצו לעשות?';
    out.suggestions = ['מי לא ענה?'];
  }
  return out;
}

/** The start chat's answer: the details the host's words hold (every key of AGENT_START_SCHEMA). */
function agentStartAnswer(host) {
  const details = {
    eventType: '',
    primary: '',
    secondary: '',
    parents: '',
    age: 0,
    date: '',
    startTime: '',
    venueName: '',
    venueAddress: '',
  };
  details.eventType = AGENT_EVENT_TYPES.find(([re]) => re.test(host))?.[1] ?? '';
  const pair = host.match(/(?:של|of)\s+([^\s,]+)\s+(?:ו-?|and\s+)([^\s,]+)/i);
  const one = host.match(/(?:של|of)\s+([^\s,]+)/i);
  if (pair) [details.primary, details.secondary] = [pair[1], pair[2]];
  else if (one) details.primary = one[1];
  const iso = host.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/);
  const dmy = host.match(/\b(\d{1,2})[./](\d{1,2})[./](20\d\d)\b/);
  if (iso) details.date = iso[0];
  else if (dmy) details.date = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  const time = host.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (time) details.startTime = `${time[1].padStart(2, '0')}:${time[2]}`;
  const venue = host.match(/(?:באולם|at)\s+["״“]([^"״”]+)["״”]/i);
  if (venue) details.venueName = venue[1];
  const any = Object.values(details).some(Boolean);
  return {
    details,
    templates: [],
    screen: /האירועים שלי|my events/i.test(host) ? 'events' : 'none',
    options: any ? [] : ['חתונה', 'בר מצווה', 'יום הולדת'],
    suggestions: [],
    reply: any ? 'מעולה, רשמתי. מה עוד חסר?' : 'איזה אירוע חוגגים?',
  };
}

async function answerAgent(res, body, profile, provider = 'anthropic') {
  const last = body.messages?.at(-1);
  const whole = textOf(last?.content);
  const host = whole.includes("The host's message:\n")
    ? whole.slice(whole.lastIndexOf("The host's message:\n") + 20).trim()
    : whole.trim();
  agentAiRequests.push({
    profile,
    provider,
    model: body.model,
    structured:
      provider === 'openai' ? body.response_format?.type === 'json_schema' : !!body.output_config?.format,
    system:
      provider === 'openai'
        ? body.messages.filter((m) => m.role === 'system').map((m) => textOf(m.content))
        : body.system.map((b) => b.text),
    messages: body.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role, content: textOf(m.content) })),
    host,
  });
  if (last?.role !== 'user' || body.stream)
    return json(res, 400, {
      type: 'error',
      error: { type: 'invalid_request_error', message: 'bad request' },
    });
  if (/נפילה|crash/i.test(host))
    return json(res, 529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
  if (/לאט|slow/i.test(host)) await new Promise((r) => setTimeout(r, 4000));
  if (res.destroyed) return;
  const out = profile === 'event' ? agentEventAnswer(host) : agentStartAnswer(host);
  if (provider === 'openai')
    return json(res, 200, {
      id: `chatcmpl_e2e_agent_${agentAiRequests.length}`,
      object: 'chat.completion',
      model: body.model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: JSON.stringify(out), refusal: null },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 2400, completion_tokens: 160, prompt_tokens_details: { cached_tokens: 2000 } },
    });
  return json(res, 200, {
    id: `msg_e2e_agent_${agentAiRequests.length}`,
    type: 'message',
    role: 'assistant',
    model: body.model,
    content: [{ type: 'text', text: JSON.stringify(out) }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 2400, output_tokens: 160, cache_read_input_tokens: 2000 },
  });
}

function answerArrange(res, body) {
  let task = null;
  try {
    task = JSON.parse(String(body.messages?.[0]?.content ?? ''));
  } catch {
    // not the expected request
  }
  arrangeAiRequests.push({ model: body.model, structured: !!body.output_config?.format, task });
  const units = Array.isArray(task?.units) ? task.units : [];
  const out = {
    add_tables: [],
    edit_tables: [],
    move_tables: [],
    clear_tables: [],
    unseat: [],
    seat: [],
    remove_tables: [],
    rules: [],
    zones: [],
    accessible_units: [],
    auto: false,
    unclear: [],
    reply: 'הכנתי את השינויים.',
  };
  const edit = (table, patch) =>
    out.edit_tables.push({
      table,
      name: null,
      seats: null,
      shape: null,
      new_number: null,
      accessible: null,
      ...patch,
    });
  for (const clause of String(task?.instruction ?? '').split(/[,،]/)) {
    const c = clause.trim();
    if (!c) continue;
    const table = Number(c.match(/(?:שולחן|table)\s*(\d+)/i)?.[1] ?? NaN);
    const add = c.match(/(?:הוסי|להוסיף|add)\D*(\d+)\s*(?:שולחנות|tables)/i);
    const of = Number(c.match(/(?:של|of)\s*(\d+)/i)?.[1] ?? NaN);
    const quoted = c.match(/["״“]([^"״”]+)["״”]/)?.[1];
    if (add)
      out.add_tables.push({
        count: Number(add[1]),
        shape: /מלבנ|rect/i.test(c) ? 'rect' : 'round',
        seats: Number.isFinite(of) ? of : 10,
        name: quoted ?? null,
        near: /במה|stage/i.test(c) ? 'stage' : null,
      });
    else if (/כולם|everyone/i.test(c)) out.auto = true;
    else if (!Number.isFinite(table)) out.unclear.push(c);
    else if (/להזיז|לשים|move|put/i.test(c)) {
      const other = Number([...c.matchAll(/(?:שולחן|table)\s*(?:מספר\s*)?(\d+)/gi)][1]?.[1] ?? NaN);
      const stage = /במה|stage/i.test(c);
      if (!Number.isFinite(other) && !stage) out.unclear.push(c);
      else
        out.move_tables.push({
          table,
          near_table: Number.isFinite(other) ? other : null,
          near_landmark: Number.isFinite(other) ? null : 'stage',
          side: null,
          swap_with: null,
        });
    } else if (/לפנות|clear/i.test(c)) out.clear_tables.push(table);
    else if (/למחוק|delete/i.test(c)) out.remove_tables.push(table);
    else if (quoted) edit(table, { name: quoted });
    else if (Number.isFinite(of)) edit(table, { seats: of });
    else if (/להושיב|seat/i.test(c)) {
      const words = c.split(/\s+/).filter((x) => x.length > 2 && !/להושיב|שולחן|seat|table/i.test(x));
      const named = units
        .filter((u) => words.some((x) => u.name.includes(x) || (u.group && u.group.includes(x))))
        .map((u) => u.ref);
      if (named.length) out.seat.push({ units: named, table });
      else out.unclear.push(c);
    } else out.unclear.push(c);
  }
  return json(res, 200, {
    id: `msg_e2e_arrange_${arrangeAiRequests.length}`,
    type: 'message',
    role: 'assistant',
    model: body.model,
    content: [{ type: 'text', text: JSON.stringify(out) }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 700, output_tokens: 120 },
  });
}

/**
 * "Change the invitation in words" (src/features/invitations/assist/edits.ts): a small reader of the
 * phrases the tests write, clause by clause (split on commas) — the title of a section "X", hide a
 * section, add questions, add a quote "X", the time HH:MM, a colour #RRGGBB; a photo is not its to change.
 */
function answerAssist(res, body) {
  let task = null;
  try {
    task = JSON.parse(String(body.messages?.[0]?.content ?? ''));
  } catch {
    // not the expected request
  }
  assistAiRequests.push({ model: body.model, structured: !!body.output_config?.format, task });
  const inv = task?.invitation ?? {};
  const sections = Array.isArray(inv.sections) ? inv.sections : [];
  const out = {
    set: [],
    add_sections: [],
    remove_sections: [],
    move_sections: [],
    add_items: [],
    remove_items: [],
    colours: [],
    font: null,
    unclear: [],
    reply: 'הכנתי את השינויים.',
  };
  const KINDS = [
    [/ספירה|countdown/i, 'countdown'],
    [/סיפור|story/i, 'story'],
    [/שאלות|questions/i, 'faq'],
    [/מתנות|gifts/i, 'gifts'],
    [/לבוש|dress/i, 'dress_code'],
    [/סדר|schedule/i, 'timeline'],
  ];
  const sectionIn = (c) => {
    const kind = KINDS.find(([re]) => re.test(c))?.[1];
    return kind ? sections.find((s) => s.kind === kind) : undefined;
  };
  for (const clause of String(task?.instruction ?? '').split(/[,،]/)) {
    const c = clause.trim();
    if (!c) continue;
    const quoted = c.match(/["״“]([^"״”]+)["״”]/)?.[1];
    const time = c.match(/\b(\d{1,2}:\d{2})\b/)?.[1];
    const hex = c.match(/#[0-9a-f]{6}\b/i)?.[0];
    const section = sectionIn(c);
    if (/תמונה|photo/i.test(c)) out.unclear.push('להחליף תמונה');
    else if (/ציטוט|quote/i.test(c) && quoted) {
      const id = (inv.canAdd ?? []).find((x) => x.kind === 'quote')?.id ?? 'quote';
      out.add_sections.push({ kind: 'quote', after: null, note: 'ציטוט חדש' });
      out.set.push({ path: `sections.@${id}.data.text`, value: quoted, note: 'הטקסט של הציטוט' });
    } else if (/למחוק|delete/i.test(c) && section)
      out.remove_sections.push({ id: section.id, note: `מחיקת ${section.id}` });
    else if (/להסתיר|hide/i.test(c) && section)
      out.set.push({
        path: `sections.@${section.id}.enabled`,
        value: false,
        note: `להסתיר את ${section.id}`,
      });
    else if (/להוסיף שאלות|add questions/i.test(c) && section?.list) {
      out.add_items.push({
        list: section.list,
        replace: true,
        items: [
          [
            { key: 'q', value: 'יש חניה במקום?' },
            { key: 'a', value: 'כן, חניה חינם לכל האורחים.' },
          ],
          [
            { key: 'q', value: 'יש הסעות?' },
            { key: 'a', value: 'הסעה תצא מתל אביב בשעה 18:00.' },
          ],
        ],
        note: 'שתי שאלות על חניה והסעות',
      });
      out.set.push({ path: `sections.@${section.id}.enabled`, value: true, note: 'להציג את השאלות' });
    } else if (/כותרת|title/i.test(c) && section && quoted)
      out.set.push({
        path: `sections.@${section.id}.data.title`,
        value: quoted,
        note: `כותרת חדשה: ${quoted}`,
      });
    else if (/שעה|time/i.test(c) && time)
      out.set.push({ path: 'event.startTime', value: time.padStart(5, '0'), note: `האירוע מתחיל ב־${time}` });
    else if (/צבע|colour|color/i.test(c) && hex)
      out.colours.push({ key: 'accent', value: hex, note: 'צבע חדש' });
    else out.unclear.push(c);
  }
  return json(res, 200, {
    id: `msg_e2e_assist_${assistAiRequests.length}`,
    type: 'message',
    role: 'assistant',
    model: body.model,
    content: [{ type: 'text', text: JSON.stringify(out) }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 3000, output_tokens: 200 },
  });
}

function answerPlanning(res, body) {
  let task = null;
  try {
    task = JSON.parse(String(body.messages?.[0]?.content ?? ''));
  } catch {
    // not the expected request
  }
  const idea = body.system.includes('ideas board');
  planningAiRequests.push({ model: body.model, kind: idea ? 'idea' : 'plan', task });
  const text = String(task?.description ?? task?.note ?? '');
  if (/crash|נפילה/i.test(text))
    return json(res, 529, { type: 'error', error: { type: 'overloaded_error', message: 'overloaded' } });
  const reply = (out) =>
    json(res, 200, {
      id: `msg_e2e_planning_${planningAiRequests.length}`,
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [{ type: 'text', text: out }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 600, output_tokens: 500 },
    });
  if (/garbage|זבל/i.test(text)) return reply('this is not json');
  if (idea)
    return reply(
      JSON.stringify({
        summary: 'A caterer worth a call',
        steps: [
          { title: 'Call the caterer and ask for a quote', category: 'catering' },
          { title: 'Book a tasting', category: 'catering' },
        ],
      }),
    );
  const he = task?.language === 'Hebrew';
  const t = (heText, enText) => (he ? heText : enText);
  const tasks = [
    ['לסגור מקום לאירוע', 'Book the place', -60, 'venue', 1],
    ['להזמין קייטרינג', 'Order the catering', -45, 'catering', 1],
    ['לבחור צלם', 'Choose a photographer', -40, 'photographer', 0],
    ['לתאם מוזיקה', 'Arrange the music', -30, 'dj', 0],
    ['לאשר תפריט סופי', 'Confirm the final menu', -14, 'catering', 0],
    ['לשלם יתרה לספקים', 'Pay the vendors’ balance', 0, null, 0],
    ['לשלוח מילות תודה', 'Send thank-yous', 7, null, 0],
  ].map(([he_, en_, offsetDays, category, priority]) => ({
    title: t(he_, en_),
    notes: null,
    offsetDays,
    category,
    priority,
  }));
  return reply(
    JSON.stringify({
      tasks,
      categories: [
        { key: 'venue', name: null, pct: 40, basis: 'fixed', required: true },
        { key: 'catering', name: null, pct: 40, basis: 'per_guest', required: true },
        { key: 'photographer', name: null, pct: 10, basis: 'fixed', required: false },
        { key: 'dj', name: null, pct: 10, basis: 'fixed', required: false },
      ],
      requiredVendors: ['venue', 'catering'],
    }),
  );
}

function answerTranslation(res, body) {
  let task = null;
  try {
    task = JSON.parse(String(body.messages?.[0]?.content ?? ''));
  } catch {
    // not the expected request
  }
  translateRequests.push({ model: body.model, structured: !!body.output_config?.format, task });
  if (!task || !Array.isArray(task.texts) || !body.max_tokens)
    return json(res, 400, {
      type: 'error',
      error: { type: 'invalid_request_error', message: 'bad request' },
    });
  const translations = task.texts.map((t) => ({ id: t.id, text: `[${task.to.code}] ${t.text}` }));
  return json(res, 200, {
    id: `msg_e2e_translate_${translateRequests.length}`,
    type: 'message',
    role: 'assistant',
    model: body.model,
    content: [{ type: 'text', text: JSON.stringify({ translations }) }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 800, output_tokens: 600 },
  });
}

function answerArt(res, body) {
  const content = Array.isArray(body.messages?.[0]?.content) ? body.messages[0].content : [];
  const texts = content.filter((c) => c?.type === 'text').map((c) => c.text);
  const images = content.filter((c) => c?.type === 'image');
  const brief = texts[0] ?? '';
  const catalogJson = brief.startsWith('Catalog:\n') ? brief.slice(9).split('\n\n')[0] : '{}';
  let catalog = {};
  try {
    catalog = JSON.parse(catalogJson);
  } catch {
    catalog = {};
  }
  artAiRequests.push({
    model: body.model,
    structured: !!body.output_config?.format,
    images: images.length,
    mediaTypes: images.map((i) => i.source?.media_type),
    bytes: images.map((i) => (i.source?.data ? Buffer.from(i.source.data, 'base64').length : 0)),
    mood: catalog.mood ?? null,
    event: catalog.event ?? null,
    templates: (catalog.templates ?? []).map((t) => t.id),
    alreadyShown: catalog.alreadyShown ?? null,
  });
  if (!body.max_tokens || !images.length)
    return json(res, 400, {
      type: 'error',
      error: { type: 'invalid_request_error', message: 'bad request' },
    });
  const mood = String(catalog.mood ?? '');
  if (/crash|נפילה/i.test(mood))
    return json(res, 529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
  const reply = (text) =>
    json(res, 200, {
      id: `msg_e2e_art_${artAiRequests.length}`,
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 2400, output_tokens: 900 },
    });
  if (/garbage|זבל/i.test(mood)) return reply('I would love to help with that invitation!');
  const shown = new Set((catalog.alreadyShown ?? []).map((c) => c.templateId));
  const all = catalog.templates ?? [];
  const fresh = all.filter((t) => !shown.has(t.id));
  const pool = (fresh.length >= 3 ? fresh : all).slice(0, 3);
  const langs = (catalog.languages ?? ['he (Hebrew)']).map((l) => String(l).split(' ')[0]);
  const he = catalog.hostLanguage === 'Hebrew';
  const line = (heText, enText) => Object.fromEntries(langs.map((l) => [l, l === 'he' ? heText : enText]));
  const slots = Object.keys(catalog.slots ?? {});
  const concepts = pool.map((t, i) => ({
    name: he ? `קונספט בדיקה ${i + 1}` : `Test concept ${i + 1}`,
    rationale: he
      ? 'עיצוב מבדיקת הבינה המלאכותית, בצבעי התמונות.'
      : 'A design from the AI stand-in, in the photos’ colors.',
    templateId: t.id,
    palette: { ...t.palette, accent: ['#9c4a2f', '#2f5d8a', '#6b4f8a'][i % 3] },
    fontPairId: (t.fontPairs[i % t.fontPairs.length] ?? t.fontPairs[0]).id,
    opening: ['envelope', 'gate', 'curtain'][i % 3],
    motion: ['gentle', 'lively', 'calm'][i % 3],
    heroPhoto: i % images.length,
    placements: images
      .map((_, p) => p)
      .filter((p) => p !== i % images.length)
      .slice(0, 2)
      .map((photo, k) => {
        const slot = slots[(i + k) % Math.max(1, slots.length)] ?? 'band';
        return { slot, photo, layout: (catalog.slots?.[slot] ?? ['full_bleed'])[0] };
      }),
    copy: {
      eyebrow: line('בשמחה גדולה', 'With great joy'),
      closing: line('מחכים לראותכם', 'We can’t wait to see you'),
    },
  }));
  return reply(JSON.stringify({ concepts }));
}

// OpenAI's image model for the AI photos (features/ai-photos/server/openai.ts), in background mode
// as on Amplify: POST /v1/responses (the image tool, the photos as input images) starts a response;
// GET /v1/responses/:id says it is working once, then completed with a JPEG — a portrait with a
// gradient and the look's name, so a screenshot shows it. A request whose text has "BLOCKME" is
// refused by the "content rules". Each request is remembered (GET /__ai/images).
const openAiKey = process.env.MOCK_OPENAI_KEY || 'e2e-openai-key';
const imageRequests = [];
const responses = new Map(); // id → { polls, blocked, look }
async function madeImage(look) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1536">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffb199"/><stop offset="1" stop-color="#7f5af0"/></linearGradient></defs>
    <rect width="1024" height="1536" fill="url(#g)"/>
    <circle cx="380" cy="640" r="170" fill="#fff" opacity="0.85"/>
    <circle cx="660" cy="660" r="170" fill="#fff" opacity="0.7"/>
    <text x="512" y="1100" font-size="96" font-family="sans-serif" text-anchor="middle" fill="#fff">${look}</text>
  </svg>`;
  return (await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer()).toString('base64');
}
async function answerImages(req, res, url) {
  if (req.headers.authorization !== `Bearer ${openAiKey}`)
    return json(res, 401, { error: { message: 'Incorrect API key provided', code: 'invalid_api_key' } });
  if (req.method === 'POST' && url.pathname === '/v1/responses') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || '{}');
    const content = body.input?.[0]?.content ?? [];
    const text = content.find((c) => c.type === 'input_text')?.text ?? '';
    imageRequests.push({
      model: body.model,
      background: body.background,
      tool: body.tools?.[0] ?? null,
      text,
      images: content.filter((c) => c.type === 'input_image').length,
    });
    const id = `resp_${imageRequests.length}`;
    const look = /The look: ([^.:]+)/.exec(text)?.[1]?.slice(0, 28) ?? 'AI';
    responses.set(id, { polls: 0, blocked: text.includes('BLOCKME'), look });
    return json(res, 200, { id, status: 'queued' });
  }
  const m = url.pathname.match(/^\/v1\/responses\/([\w-]+)$/);
  if (req.method === 'GET' && m && responses.has(m[1])) {
    const r = responses.get(m[1]);
    if (r.polls++ < 1) return json(res, 200, { id: m[1], status: 'in_progress' });
    if (r.blocked)
      return json(res, 200, {
        id: m[1],
        status: 'failed',
        error: { code: 'content_policy_violation', message: 'Refused by the safety system' },
      });
    return json(res, 200, {
      id: m[1],
      status: 'completed',
      output: [{ type: 'image_generation_call', status: 'completed', result: await madeImage(r.look) }],
    });
  }
  return json(res, 404, { error: { message: 'Unknown path' } });
}

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true });
  if (req.method === 'GET' && url.pathname === '/__sent') {
    const to = url.searchParams.get('to');
    return json(res, 200, to ? sent.filter((m) => m.to === to) : sent);
  }
  if (req.method === 'GET' && url.pathname === '/__ai') return json(res, 200, aiRequests);
  if (req.method === 'GET' && url.pathname === '/__ai/gallery') return json(res, 200, galleryAiRequests);
  if (req.method === 'GET' && url.pathname === '/__ai/translate') return json(res, 200, translateRequests);
  if (req.method === 'GET' && url.pathname === '/__ai/planning') return json(res, 200, planningAiRequests);
  if (req.method === 'GET' && url.pathname === '/__ai/seating') return json(res, 200, seatingAiRequests);
  if (req.method === 'GET' && url.pathname === '/__ai/agent') return json(res, 200, agentAiRequests);
  if (req.method === 'GET' && url.pathname === '/__ai/agent-chat') return json(res, 200, agentChatRequests);
  if (req.method === 'GET' && url.pathname === '/__ai/arrange') return json(res, 200, arrangeAiRequests);
  if (req.method === 'GET' && url.pathname === '/__ai/assist') return json(res, 200, assistAiRequests);
  if (req.method === 'GET' && url.pathname === '/__ai/art') return json(res, 200, artAiRequests);
  if (req.method === 'POST' && url.pathname === '/v1/messages') return answerAi(req, res);
  if (req.method === 'POST' && url.pathname === '/v1/chat/completions')
    return answerChatCompletions(req, res);
  if (req.method === 'GET' && url.pathname === '/__ai/images') return json(res, 200, imageRequests);
  if (url.pathname.startsWith('/v1/responses')) return answerImages(req, res, url);
  const match = url.pathname.match(/^\/v[\d.]+\/(\d+)\/messages$/);
  if (req.method !== 'POST' || !match)
    return json(res, 404, { error: { message: 'Unknown path', code: 100 } });
  if (req.headers.authorization !== `Bearer ${token}`)
    return json(res, 401, { error: { message: 'Invalid OAuth access token.', code: 190 } });
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw || '{}');
  if (body.messaging_product !== 'whatsapp' || body.type !== 'template' || !body.template?.name)
    return json(res, 400, { error: { message: 'Invalid parameter', code: 100 } });
  const to = String(body.to);
  const language = body.template.language?.code;
  if (approvedLangs.length && !approvedLangs.includes(language))
    return json(res, 404, {
      error: {
        message: '(#132001) Template name does not exist in the translation',
        code: 132001,
        error_data: { details: `template name (${body.template.name}) does not exist in ${language}` },
      },
    });
  if (to.endsWith('9999')) return json(res, 400, { error: { message: 'Rate limit hit', code: 130429 } });
  if (to.endsWith('0000'))
    return json(res, 400, {
      error: {
        message: 'Message undeliverable',
        code: 131026,
        error_data: { details: 'not a WhatsApp user' },
      },
    });
  const id = `wamid.e2e.${++n}`;
  const [bodyPart, button] = body.template.components ?? [];
  sent.push({
    id,
    to,
    template: body.template.name,
    language,
    params: (bodyPart?.parameters ?? []).map((p) => p.text),
    button: button?.parameters?.[0]?.text ?? null,
    ref: body.biz_opaque_callback_data ?? null,
  });
  return json(res, 200, {
    messaging_product: 'whatsapp',
    contacts: [{ input: to, wa_id: to }],
    messages: [{ id, message_status: 'accepted' }],
  });
}).listen(port, '127.0.0.1', () => console.log(`mock WhatsApp + AI on :${port}`));

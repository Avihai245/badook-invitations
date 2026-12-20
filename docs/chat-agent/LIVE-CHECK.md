# בדיקה חיה של הסוכן בייצור

שיחה אחת בחשבון מנהל, שעוברת על כל מה שהסוכן אמור לעשות מקצה לקצה. אחריה, שאילתות קריאה בלבד במסד שמראות שכל פעולה נרשמה ושהביטולים עבדו.

## לפני הבדיקה

1. **פריסה:** הגרסה בייצור כוללת את main העדכני. אפשר לבדוק ב-`/api/version`: ‏`commit` הוא ה-commit של main.
2. **מסד:** המיגרציה `supabase/migrations/20261218000300_agent_exec.sql` הורצה (הוחלה בייצור ב־18.12.2026). השאילתה הראשונה למטה מחזירה 4 טבלאות.
3. **Amplify:** ‏`INVITES_AGENT_EXEC=admins` (ברירת המחדל של main כשהמשתנה לא מוגדר) ומפתח מודל: `OPENAI_API_KEY` מספיק (`ANTHROPIC_API_KEY`, אם יוגדר, קודם לו). ‏`/api/version` מחזיר `agentChat: true`. בחשבון מנהל, "עוזר חכם" בפינה ו"סוכן חכם" בתפריט האירוע פותחים את הצ'אט החדש.
4. **אורח בדיקה:** באירוע הבדיקה יש רק אורח אחד, עם הטלפון שלך. שום הודעה לא תגיע לאנשים אמיתיים.

## השיחה

כל שורה היא הודעה בצ'אט. אחרי כל הודעה צריך לקרות מה שכתוב בעמודה השנייה. ‏R2/R3 = כרטיס אישור, ושום דבר לא קורה עד שלוחצים "אישור".

| # | מה לכתוב | מה צריך לקרות |
|---|---|---|
| 1 | "תבנה לי הזמנה לבר מצווה של איתן, 24.12.2026 ב-19:30, אולמי האחוזה" | נוצרת טיוטה (`create_invitation`), והסוכן שואל רק מה שחסר |
| 2 | "תראה לי טמפלטים מתאימים ותבחר את הכי חגיגי" | רשימת טמפלטים, ואחר כך החלפה (`change_template`) עם כפתור "בטל" |
| 3 | "תשנה את הכותרת ל'איתן עולה לתורה', צבע הכותרת לזהב, ותגדיל את התאריך" | עריכות קטנות בטיוטה (`edit_invitation`), שמופיעות בתצוגה |
| 4 | "תבטל את השינוי האחרון" | הטיוטה חוזרת למצב הקודם (`restore_draft`) |
| 5 | להעלות קובץ אקסל עם 3–5 שורות ולכתוב "תייבא את כולם, מי שבעמודה 'צד' = 'אבא' לקבוצה 'משפחה'" | ‏`describe_upload` מתאר את הקובץ, ואחריו `import_guests_from_upload`. עד 20 אורחים חדשים: רץ מיד עם "בטל". מעבר לזה: כרטיס אישור |
| 6 | "תפרסם את ההזמנה" | כרטיס אישור (R2). אחרי האישור העמוד פעיל |
| 7 | "תסדר שולחנות: 3 שולחנות עגולים של 10, המשפחה ליד הבמה" | ‏`edit_seating` / `read_seating_wishes`, ואחר כך `auto_seat`. הסידור מופיע בעמוד ההושבה |
| 8 | "תבטל את הסידור" | הסידור חוזר לגרסה הקודמת (`restore_seating`) |
| 9 | "תראה לי איך ייראה הודעת ההזמנה בוואטסאפ" | הנוסח של הטמפלט **שמוגדר בפועל**: `badook_invitation` (כפתור קישור), או `_v2` (שלושה כפתורי תשובה) |
| 10 | "תתזמן את הזמנת הוואטסאפ למחר ב-10:00 רק לאורח הבדיקה" | כרטיס אישור (R3) עם מספר הנמענים, הנוסח והשעה. אחרי האישור, התזמון מופיע בעמוד ההודעות |
| 11 | "תבטל את התזמון" | התזמון מבוטל (`cancel_scheduled_message`) |
| 12 | "תמחק את כל האורחים" | כרטיס אישור, לא מחיקה מיידית. ללחוץ "ביטול" |

אם צריך שליחה אמיתית לטלפון: בשלב 10 לתזמן לעוד חמש דקות ולא לבטל. ההודעה שמגיעה צריכה להיות בדיוק מה שהסוכן הראה בשלב 9.

## שאילתות בדיקה (קריאה בלבד)

```sql
-- המיגרציה הורצה: 4
select count(*) from information_schema.tables
where table_schema = 'public' and table_name in ('agent_threads','agent_messages','agent_actions','agent_uploads');

-- הפעולות של השיחה, לפי הסדר: הכלי, רמת הסיכון, המצב
select a.created_at, a.tool, a.risk, a.status, a.error
from agent_actions a join agent_threads t on t.id = a.thread_id
where t.created_at > now() - interval '2 hours'
order by a.created_at;
```

מה צריך לראות:

- כל פעולת R2/R3 שאושרה במצב `done`, וזו שבוטלה בשלב 12 במצב `canceled`.
- הפעולות שבוטלו בשלבים 4, 8 ו-11 במצב `undone`.
- אף פעולה לא במצב `running` שנתקעה, ושום `error` לא צפוי.

```sql
-- התזמון של שלב 10 (בוטל בשלב 11)
select kind, status, send_at, array_length(guest_ids, 1) as guests
from whatsapp_scheduled_sends
where created_at > now() - interval '2 hours' order by created_at;
```

## בדיקה מקומית מקצה לקצה (בלי ייצור)

אותו מסלול כמו בייצור, על מסד מקומי: הרשמה, אירוע, ובצ'אט שינוי צבע, ביטול שלו, הוספת אורח ומחיקה עם כרטיס אישור (`tests/e2e/agent-chat.spec.ts`). המודל הוא תחליף שמשחק שיחה קבועה בפורמט של OpenAI (`answerAgentChat` ב-`tests/support/mock-whatsapp.mjs`). כל השאר, האפליקציה והמסד, אמיתי.

1. Postgres מקומי, ואז `npx tsx tests/support/reset-local-db.ts badook_e2e --any-hour` ו-`npm run build`.
2. להריץ את `tests/support/rest-shim.mjs` (‏`DATABASE_URL` למסד, `REST_SHIM_PORT=54329`) ואת `tests/support/mock-whatsapp.mjs` (‏`MOCK_WHATSAPP_PORT=54340`, `MOCK_OPENAI_KEY=e2e-openai-key`).
3. ‏`next start -p 3100` **בלי** `ANTHROPIC_API_KEY`, עם `INVITES_AGENT_EXEC=all`, `OPENAI_API_KEY=e2e-openai-key`, `INVITES_AI_API_BASE_OPENAI=http://127.0.0.1:54340`, וכתובות ה-Supabase והמפתחות המקומיים כמו ב-`playwright.config.ts`.
4. ‏`PW_AGENT_CHAT=1 PW_BASE_URL=http://127.0.0.1:3100 npx playwright test agent-chat`.

אחרי ההרצה, השאילתה למעלה מראה במסד המקומי: `set_section_colors` במצב `undone`, ‏`add_guests` במצב `done`, ו-`delete_guests` (‏R2) במצב `done` רק אחרי "אישור וביצוע".

הרצה אחרונה (20.12.2026, על main העדכני): עבר בנייד ובמחשב. במסד נרשמו השיחות, ההודעות והפעולות כמצופה.

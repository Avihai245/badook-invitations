# מיילים של הרשמה ואיפוס סיסמה

- Supabase Auth קורא לפונקציה `send-auth-email` (Auth → Hooks → Send Email), והיא שולחת דרך Resend. הקוד: `supabase/functions/send-auth-email`.
- בהרשמה ובאיפוס סיסמה יש במייל כפתור אחד, אל `/auth/confirm?token_hash=…&type=…&next=…`. העמוד מאמת את הכתובת, מחבר וממשיך לבד.
- הקישור עובד בכל דפדפן. הוא לא תלוי בדפדפן שבו נרשמו (למשל זה של אינסטגרם).
- סורק מיילים שרק מוריד את העמוד לא מנצל את הקישור: האימות קורה רק כשהעמוד רץ ומוצג.
- מיזוג ל־main לא מעלה את הפונקציה. מעלים אותה בנפרד, **אחרי** שהאתר עם `/auth/confirm` באוויר, עם `verify_jwt` כבוי:
  `supabase functions deploy send-auth-email --no-verify-jwt --project-ref ulbdxqwziikrginjqqbv`
- סודות של הפונקציה: `HOOK_SECRET`, `RESEND_API_KEY`.

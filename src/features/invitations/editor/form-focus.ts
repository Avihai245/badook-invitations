/**
 * The form panel's element (FormPanel): the editor's main landmark, where the skip link and a rail row
 * chosen with the keyboard send the focus.
 */
export const EDITOR_FORM_ID = 'editor-form';

/**
 * Takes the keyboard to the form (a rail row chosen with Enter or Space): the section opened there, not
 * some 37 Tab presses away. Once the new section has rendered; the landmark is named by its title.
 */
export function focusEditorForm() {
  requestAnimationFrame(() => document.getElementById(EDITOR_FORM_ID)?.focus({ preventScroll: true }));
}

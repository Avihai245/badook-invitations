/** Anywhere in the editor: open the publish dialog (EditorShell listens). */
export const OPEN_PUBLISH_EVENT = 'editor:open-publish';

export const openPublishDialog = () => window.dispatchEvent(new Event(OPEN_PUBLISH_EVENT));

/** Anywhere in the editor: open "change it in words" (EditorShell listens; features.assist). */
export const OPEN_ASSIST_EVENT = 'editor:open-assist';

export const openAssistDialog = () => window.dispatchEvent(new Event(OPEN_ASSIST_EVENT));

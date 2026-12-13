'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import type { OgPreview, PlanIdea } from '../../model/plan';
import type { ConvertKind, IdeaPatchInput } from '../../model/schemas-ideas';
import { usePlan } from '../PlanProvider';
import { DELETE_UNDO_MS, useDeferredDelete } from '../useDeferredDelete';
import { readApi, uploadIdeaImage } from './api';
import {
  AUTO_PREVIEW_MS,
  byBoard,
  hasPreview,
  localIdea,
  newId,
  readTried,
  rememberTried,
  type Composed,
} from './model';

/** The fields of a card the board changes (the same names as the API's). */
export type IdeaFields = Partial<
  Pick<
    PlanIdea,
    | 'type'
    | 'title'
    | 'body'
    | 'url'
    | 'ogPreview'
    | 'imagePath'
    | 'color'
    | 'tags'
    | 'pinned'
    | 'items'
    | 'sort'
  >
>;

export interface ConvertData {
  title?: string;
  dueDate?: string | null;
  category?: string | null;
  notes?: string | null;
  name?: string;
  url?: string | null;
  categoryId?: string;
  estimate?: number | null;
}

interface Answer {
  idea?: PlanIdea;
  code?: string;
  created?: { taskId?: string; vendorId?: string; itemId?: string };
}

type PreviewAnswer = { preview?: OgPreview; code?: string };

/** This browser's own storage, where it has one (not in a private window that refuses it). */
function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Everything the ideas board does to the plan: each change shows at once (an optimistic patch of the
 * plan's view), is sent to the API, and is taken back with a message when it did not go through. Link
 * previews and pictures are read quietly (they are not changes, so the "all changes saved" line stays).
 * A delete waits out its Undo window before it is sent (see useDeferredDelete), so Undo puts the card
 * back exactly as it was, with its links to what it became.
 */
export function useIdeas() {
  const plan = usePlan();
  const { t } = useUi();
  const T = t.planning.ideas;
  const { toast } = useToast();
  const view = plan.view;

  const latest = useRef(view.ideas);
  useEffect(() => {
    latest.current = view.ideas;
  });
  const find = useCallback((id: string) => latest.current.find((i) => i.id === id), []);

  const ideas = useMemo(() => [...view.ideas].sort(byBoard), [view.ideas]);
  const [previewing, setPreviewing] = useState<ReadonlySet<string>>(new Set());
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  /** names of what a card became, until the plan is read again */
  const [names, setNames] = useState<Record<string, string>>({});
  const asked = useRef(new Set<string>());
  const retried = useRef(new Set<string>());
  /** link cards whose page was read (or tried) in this visit (and see readTried for earlier visits) */
  const tried = useRef(new Set<string>());

  const put = useCallback(
    (idea: PlanIdea) =>
      plan.patch((v) => ({ ...v, ideas: v.ideas.map((i) => (i.id === idea.id ? idea : i)) })),
    [plan],
  );
  const insert = useCallback(
    (idea: PlanIdea) =>
      plan.patch((v) => ({ ...v, ideas: [idea, ...v.ideas.filter((i) => i.id !== idea.id)] })),
    [plan],
  );
  const drop = useCallback(
    (id: string) => plan.patch((v) => ({ ...v, ideas: v.ideas.filter((i) => i.id !== id) })),
    [plan],
  );

  const failed = useCallback(
    (code: string | undefined, fallback: string) =>
      toast({
        variant: 'danger',
        title:
          code === 'too_many'
            ? T.toast.tooMany
            : code === 'too_large'
              ? T.toast.tooLarge
              : code === 'invalid_image'
                ? T.toast.imageInvalid
                : code === 'empty'
                  ? T.editor.empty
                  : fallback,
      }),
    [T, toast],
  );

  /** The newest change sent for each card (an older answer must not undo a newer change still on its way). */
  const sent = useRef(new Map<string, number>());

  /** Changes a card: now on the board, then on the server; taken back with a message if refused. */
  const save = useCallback(
    async (id: string, fields: IdeaFields): Promise<boolean> => {
      const before = find(id);
      if (!before) return false;
      const n = (sent.current.get(id) ?? 0) + 1;
      sent.current.set(id, n);
      put({ ...before, ...fields });
      const res = await plan.call<Answer>('/ideas', { op: 'save', idea: { id, ...fields } });
      const newest = sent.current.get(id) === n;
      if (!res.ok || !res.body?.idea) {
        const now = find(id);
        // (a newer change is still on its way: its answer settles the card)
        if (now && newest) put({ ...now, ...pick(before, fields) });
        failed(res.body?.code, T.toast.saveFailed);
        return false;
      }
      if (newest) put(res.body.idea);
      return true;
    },
    [T.toast.saveFailed, failed, find, plan, put],
  );

  /**
   * Reads the page of a link card and keeps what it offers on the card. The host hears of a page that
   * could not be read only when they asked for it (adding the link, changing its address), not when the
   * board read it by itself (`auto`). A read is remembered on this browser, whatever came of it, so a page
   * that cannot be read is not read again by itself on the next visit.
   */
  const loadPreview = useCallback(
    async (
      id: string,
      url: string,
      { started, auto = false }: { started?: Promise<PreviewAnswer | null>; auto?: boolean } = {},
    ) => {
      tried.current.add(id);
      setPreviewing((s) => new Set(s).add(id));
      try {
        const answer =
          (await started) ??
          (await readApi<PreviewAnswer>(plan.id, '/ideas/preview', { url }).then((r) =>
            r.ok ? r.body : { code: r.body?.code ?? 'failed' },
          ));
        rememberTried(browserStorage(), plan.id, id, Date.now());
        const preview = answer?.preview;
        if (hasPreview(preview ?? null)) {
          // only if the card is still there with this address
          if (find(id)?.url === url) await save(id, { ogPreview: preview });
        } else if (!auto)
          toast({ title: answer?.code === 'rate_limited' ? T.preview.limit : T.preview.failed });
      } finally {
        setPreviewing((s) => {
          const next = new Set(s);
          next.delete(id);
          return next;
        });
      }
    },
    [T.preview.failed, T.preview.limit, find, plan.id, save, toast],
  );

  /** Adds a card (at the top, at once). Answers the saved card, or null when it was refused. */
  const create = useCallback(
    async (fields: IdeaFields, id: string = newId()): Promise<PlanIdea | null> => {
      insert(localIdea(fields, id, latest.current, Date.now()));
      const res = await plan.call<Answer>('/ideas', { op: 'save', idea: { id, ...fields } });
      if (!res.ok || !res.body?.idea) {
        drop(id);
        failed(res.body?.code, T.toast.saveFailed);
        return null;
      }
      put(res.body.idea);
      return res.body.idea;
    },
    [T.toast.saveFailed, drop, failed, insert, plan, put],
  );

  /** A new card with its fields; a link card also asks for its page's preview. */
  const add = useCallback(
    async (fields: IdeaFields): Promise<boolean> => {
      const id = newId();
      const url = fields.type === 'link' && fields.url ? fields.url : null;
      // the preview is read while the card is saved
      const started = url
        ? readApi<PreviewAnswer>(plan.id, '/ideas/preview', { url }).then((r) =>
            r.ok ? r.body : { code: r.body?.code ?? 'failed' },
          )
        : undefined;
      if (url) {
        tried.current.add(id);
        setPreviewing((s) => new Set(s).add(id));
      }
      const idea = await create(fields, id);
      if (url) {
        if (idea) await loadPreview(id, url, { started });
        else
          setPreviewing((s) => {
            const next = new Set(s);
            next.delete(id);
            return next;
          });
      }
      return !!idea;
    },
    [create, loadPreview, plan.id],
  );

  /** The one-line composer's text: a pasted link becomes a link card, anything else a note. */
  const addComposed = useCallback(
    (c: Composed) => add(c.type === 'link' ? { type: 'link', url: c.url } : { type: 'note', body: c.body }),
    [add],
  );

  /** Saves the editor's changes to a card, and reads the page again when its address changed. */
  const edit = useCallback(
    async (id: string, patch: IdeaPatchInput): Promise<boolean> => {
      const { id: _ignored, ...fields } = patch;
      if (Object.keys(fields).length === 0) return true;
      const ok = await save(id, fields as IdeaFields);
      const url = typeof fields.url === 'string' ? fields.url : null;
      if (ok && url) void loadPreview(id, url);
      return ok;
    },
    [loadPreview, save],
  );

  /**
   * Deletes a card: it leaves the board at once, with a toast that puts it back. The delete is sent only
   * when the toast's time is up (or as the host leaves), so Undo sends nothing: the card is back as the
   * server still has it, with its links to the task, vendor or budget line it became.
   */
  const { remove } = useDeferredDelete('ideas', {
    offer: (_idea, undo) =>
      toast({
        title: T.toast.deleted,
        duration: DELETE_UNDO_MS,
        action: { label: t.planning.common.undo, altText: T.toast.undoAlt, onClick: undo },
      }),
    restored: () => toast({ title: T.toast.restored, variant: 'success' }),
    failed: () => toast({ variant: 'danger', title: T.toast.deleteFailed }),
  });

  /** Ticks (or unticks) one line of a checklist card. */
  const tick = useCallback(
    (id: string, index: number) => {
      const idea = find(id);
      if (!idea?.items[index]) return;
      void save(id, { items: idea.items.map((l, i) => (i === index ? { ...l, done: !l.done } : l)) });
    },
    [find, save],
  );

  /** Makes a task, vendor or budget line from a card; the card keeps a link to it (and it to the card). */
  const convert = useCallback(
    async (idea: PlanIdea, kind: ConvertKind, data: ConvertData): Promise<boolean> => {
      const res = await plan.call<Answer>('/ideas', { op: 'convert', id: idea.id, kind, data });
      const answer = res.body;
      if (!res.ok || !answer?.idea) {
        const code = answer?.code;
        toast({
          variant: 'danger',
          title:
            code === 'too_many'
              ? T.convert.errors.too_many
              : code === 'invalid_link'
                ? T.convert.errors.invalid_link
                : T.convert.errors.failed,
        });
        return false;
      }
      put(answer.idea);
      const made = answer.created?.taskId ?? answer.created?.vendorId ?? answer.created?.itemId;
      const name = data.title ?? data.name;
      if (made && name) setNames((n) => ({ ...n, [made]: name }));
      // the new row is the server's to describe (its place in the list, the budget's totals)
      void plan.refresh();
      toast({ title: T.convert[kind].done, variant: 'success' });
      return true;
    },
    [T.convert, plan, put, toast],
  );

  // the signed addresses of the pictures on the board (a card shows its picture from the files route)
  useEffect(() => {
    const need = view.ideas.map((i) => i.imagePath).filter((p): p is string => !!p && !asked.current.has(p));
    if (need.length === 0) return;
    const paths = [...new Set(need)];
    for (const p of paths) asked.current.add(p);
    void (async () => {
      for (let i = 0; i < paths.length; i += 60) {
        const res = await readApi<{ urls?: Record<string, string> }>(plan.id, '/files', {
          op: 'read',
          paths: paths.slice(i, i + 60),
        });
        const urls = res.body?.urls;
        if (res.ok && urls) setImageUrls((u) => ({ ...u, ...urls }));
      }
    })();
  }, [view.ideas, plan.id]);

  // A link added a moment ago somewhere else (the quick-add) has no preview yet: its page is read once,
  // quietly. Once on this browser, not once a visit: a page that could not be read is not read again on
  // every reload, each time spending one of the hour's previews.
  useEffect(() => {
    const now = Date.now();
    const due = view.ideas.filter(
      (i): i is PlanIdea & { url: string } =>
        i.type === 'link' &&
        !!i.url &&
        !i.ogPreview &&
        !tried.current.has(i.id) &&
        Date.parse(i.createdAt) > now - AUTO_PREVIEW_MS,
    );
    if (due.length === 0) return;
    const before = readTried(browserStorage(), plan.id, now);
    for (const i of due) {
      tried.current.add(i.id);
      if (!before.has(i.id)) void loadPreview(i.id, i.url, { auto: true });
    }
  }, [view.ideas, loadPreview, plan.id]);

  /** A picture that did not load (its signed address ran out): asks for a new address, once. */
  const imageFailed = useCallback(
    (path: string) => {
      if (retried.current.has(path)) return;
      retried.current.add(path);
      void readApi<{ urls?: Record<string, string> }>(plan.id, '/files', { op: 'read', paths: [path] }).then(
        (res) => {
          const urls = res.body?.urls;
          if (res.ok && urls) setImageUrls((u) => ({ ...u, ...urls }));
        },
      );
    },
    [plan.id],
  );

  /** Uploads the editor's picture; it shows from the file itself until a signed address is read. */
  const uploadImage = useCallback(
    async (file: File): Promise<string> => {
      const { path, blob } = await uploadIdeaImage(plan.call, file);
      asked.current.add(path);
      setImageUrls((u) => ({ ...u, [path]: URL.createObjectURL(blob) }));
      return path;
    },
    [plan.call],
  );

  return {
    ideas,
    previewing,
    imageUrls,
    names,
    save,
    add,
    addComposed,
    edit,
    remove,
    tick,
    convert,
    imageFailed,
    uploadImage,
  };
}

export type IdeasApi = ReturnType<typeof useIdeas>;

/** The previous values of the fields a change touched (to take it back). */
function pick(idea: PlanIdea, fields: IdeaFields): IdeaFields {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(fields)) out[key] = idea[key as keyof PlanIdea];
  return out as IdeaFields;
}

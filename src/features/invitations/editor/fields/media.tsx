'use client';

import { Crosshair, ImageUp, Link2, Trash2, Upload } from 'lucide-react';
import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { Button, Dialog, Field, Input, cn } from '@/components/app';
import { fmt } from '@/lib/i18n/app';
import { useUi } from '@/lib/i18n/client';
import type { AssetRef, Media } from '../../contracts/types';
import { hostApi } from '../../app/api';
import {
  canonicalVideoLink,
  formatStartTime,
  parseVideoLink,
  videoStillUrl,
  type VideoLink,
} from '../../lib/video-links';
import { placeholderArt } from '../../renderer/placeholders';
import { getAt } from '../paths';
import { useEditor } from '../state/EditorProvider';
import { CaptionsField } from './captions';
import { FieldFrame } from './fields';
import { looksLikeImage, prepareImage } from './prepare-image';
import { prepareVideo } from './prepare-video';

export const IMAGE_TYPES = 'image/jpeg,image/png,image/webp,image/avif';
export const VIDEO_TYPES = 'video/mp4';
export const AUDIO_TYPES = 'audio/mpeg';

export type UploadKind = 'image' | 'video' | 'audio';

export class UploadError extends Error {
  constructor(
    readonly code: 'too_large' | 'unsupported_type' | 'unreadable' | 'failed',
    readonly max?: number,
  ) {
    super(code);
  }
}

type UploadTicket =
  { ok: true; url: string; ref: AssetRef; kind: UploadKind } | { ok: false; code: string; max?: number };

/** PUT to the signed upload URL with progress events (fetch has none). */
function put(url: string, file: Blob, onProgress?: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('content-type', file.type);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(
            new UploadError(
              xhr.status === 413 ? 'too_large' : xhr.status === 415 ? 'unsupported_type' : 'failed',
            ),
          );
    xhr.onerror = () => reject(new UploadError('failed'));
    xhr.send(file);
  });
}

/**
 * §4 uploads: the API checks type/size and returns a signed URL for `<user>/<invitation>/<uuid>.<ext>`
 * in the invitation-media bucket; the browser sends the file straight to storage.
 */
export async function uploadFile(
  invitationId: string,
  original: Blob,
  onProgress?: (percent: number) => void,
): Promise<{ ref: AssetRef; kind: UploadKind; width?: number; height?: number }> {
  // a "photo" that doesn't start like one (a text file or a page named photo.jpg) would be stored and
  // shown as a broken picture: it is refused here, before anything goes up
  if (IMAGE_TYPES.split(',').includes(original.type) && !(await looksLikeImage(original)))
    throw new UploadError('unreadable');
  // a photo goes up ready for phones: upright, ≤ 2560px, WebP (prepare-image.ts), with its size
  const photo = await prepareImage(original);
  // and a video: 720p H.264 that starts at once on a phone (prepare-video.ts) — it takes about as long
  // as the clip, so it fills the first half of the progress bar and the upload the second
  const video = photo ? null : await prepareVideo(original, (done) => onProgress?.(Math.round(done * 50)));
  const prepared = photo ?? video;
  const file = prepared?.file ?? original;
  const res = await hostApi<UploadTicket>(`/api/invitations/${invitationId}/uploads`, {
    method: 'POST',
    body: { contentType: file.type, size: file.size },
  });
  const body = res.body;
  if (!res.ok || !body?.ok)
    throw new UploadError(
      res.status === 413 ? 'too_large' : res.status === 415 ? 'unsupported_type' : 'failed',
      body && !body.ok ? body.max : undefined,
    );
  await put(
    body.url,
    file,
    video?.transcoded && onProgress ? (percent) => onProgress(50 + Math.round(percent / 2)) : onProgress,
  );
  return prepared
    ? { ref: body.ref, kind: body.kind, width: prepared.width, height: prepared.height }
    : { ref: body.ref, kind: body.kind };
}

/** An upload's pixel size, for the document (Media.width / height), when it was read. */
export function size(res: { width?: number; height?: number }): { width?: number; height?: number } {
  return res.width && res.height ? { width: res.width, height: res.height } : {};
}

/** uploadFile for the invitation being edited. */
export function useUpload() {
  const { meta } = useEditor();
  return useCallback(
    (file: File, onProgress?: (percent: number) => void) => uploadFile(meta.id, file, onProgress),
    [meta.id],
  );
}

/** Upload state + the localized error of a failed upload. */
export function useUploader() {
  const upload = useUpload();
  const { t } = useUi();
  const u = t.editor.upload;
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (file: File) => {
      setError(null);
      setProgress(0);
      try {
        return await upload(file, setProgress);
      } catch (err) {
        const e = err instanceof UploadError ? err : new UploadError('failed');
        setError(
          e.code === 'too_large'
            ? fmt(u.tooLarge, { max: e.max ? fmt(u.mb, { n: Math.round(e.max / 1024 / 1024) }) : '' })
            : e.code === 'unsupported_type'
              ? u.badType
              : e.code === 'unreadable'
                ? u.unreadable
                : u.failed,
        );
        return null;
      } finally {
        setProgress(null);
      }
    },
    [upload, u],
  );
  return { run, progress, error };
}

/**
 * A still of a video the host picked, read from the file itself (no upload needed): a frame a little
 * in (the very first is often black), at most 1280px, as a JPEG — the hero's poster until the video
 * plays and the link preview's picture. null when this browser can't decode the video.
 */
export async function captureVideoStill(file: File): Promise<File | null> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  const wait = (event: string, ms: number) =>
    new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('timeout')), ms);
      v.addEventListener(event, () => (window.clearTimeout(timer), resolve()), { once: true });
      v.addEventListener('error', () => (window.clearTimeout(timer), reject(new Error('decode'))), {
        once: true,
      });
    });
  try {
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = url;
    await wait('loadeddata', 10_000);
    const seeked = wait('seeked', 5000);
    v.currentTime = Math.min(0.5, (Number.isFinite(v.duration) ? v.duration : 1) / 4);
    await seeked;
    const scale = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(v.videoWidth * scale);
    canvas.height = Math.round(v.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx || !canvas.width || !canvas.height) return null;
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
    return blob ? new File([blob], 'poster.jpg', { type: 'image/jpeg' }) : null;
  } catch {
    return null;
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}

/**
 * YouTube's still for a link: the full-size 16:9 frame when the video has one (HD uploads), else the
 * smaller one every video has — found out here, once, so the invitation asks for one picture that
 * exists instead of trying one that may be missing (a 404 in every guest's console).
 */
async function youtubeStill(link: VideoLink): Promise<string | null> {
  const maxres = link.provider === 'youtube' ? videoStillUrl(link, 'maxres') : null;
  if (!maxres) return null;
  const full = await new Promise<boolean>((resolve) => {
    const img = new Image();
    // a missing still comes back as a 120×90 grey placeholder (or an error)
    img.onload = () => resolve(img.naturalWidth > 120);
    img.onerror = () => resolve(false);
    img.src = maxres;
  });
  return full ? maxres : videoStillUrl(link, 'hq');
}

/** Vimeo's still for a link (its oEmbed answers browsers directly); null when it can't be had. */
async function vimeoStill(link: VideoLink): Promise<string | null> {
  if (link.provider !== 'vimeo') return null;
  try {
    const q = new URLSearchParams({ url: canonicalVideoLink(link), width: '1280' });
    const res = await fetch(`https://vimeo.com/api/oembed.json?${q.toString()}`);
    const body = (await res.json()) as { thumbnail_url?: unknown };
    const still = typeof body.thumbnail_url === 'string' ? body.thumbnail_url : null;
    return still?.startsWith('https://') ? still : null;
  } catch {
    return null;
  }
}

/**
 * Opens the file picker: the dashed "upload" tile (app.html `.thumb.upload`, sized by `className`), or
 * a small secondary button (`variant="button"`, e.g. "replace").
 */
export function UploadTile({
  label,
  accept,
  multiple = false,
  onFiles,
  progress,
  variant = 'tile',
  disabled = false,
  className,
}: {
  label: string;
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  progress: number | null;
  variant?: 'tile' | 'button';
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useUi();
  const input = useRef<HTMLInputElement>(null);
  const busy = progress !== null;
  const text = busy ? fmt(t.editor.upload.uploading, { percent: progress }) : label;
  return (
    <>
      {variant === 'button' ? (
        <Button
          variant="secondary"
          size="sm"
          icon={<Upload />}
          onClick={() => input.current?.click()}
          loading={busy}
          disabled={disabled}
          className={className}
        >
          <span aria-live="polite">{text}</span>
        </Button>
      ) : (
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={busy || disabled}
          aria-busy={busy || undefined}
          className={cn(
            'grid place-items-center rounded-input border-[1.5px] border-dashed border-line-strong bg-surface p-2 text-center text-[12px] text-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-60',
            busy && 'disabled:cursor-progress disabled:opacity-100',
            className,
          )}
        >
          <span className="flex flex-col items-center gap-1" aria-live="polite">
            <Upload aria-hidden size={18} strokeWidth={1.75} />
            {text}
          </span>
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

function Thumb({
  selected,
  onClick,
  background,
  url,
  kind,
  caption,
  label,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  background?: string;
  url: string | null;
  kind: 'image' | 'video';
  caption?: string;
  label: string;
  children?: ReactNode;
}) {
  return (
    <div className="relative">
      <button
        type="button"
        aria-pressed={selected}
        aria-label={label}
        onClick={onClick}
        className={cn(
          'relative block aspect-[9/16] w-full overflow-hidden rounded-input border-2',
          selected ? 'border-ink' : 'border-transparent hover:border-line-strong',
        )}
        style={{ background: background ?? '#EFEDEA' }}
      >
        {url && kind === 'image' ? (
          <img src={url} alt="" className="absolute inset-0 size-full object-cover" />
        ) : null}
        {url && kind === 'video' ? (
          <video
            src={url}
            muted
            playsInline
            preload="metadata"
            className="absolute inset-0 size-full object-cover"
          />
        ) : null}
        {caption ? (
          <span className="absolute inset-x-0 bottom-0 bg-linear-to-b from-transparent to-black/55 p-1.5 text-start text-[11px] text-white">
            {caption}
          </span>
        ) : null}
      </button>
      {children}
    </div>
  );
}

/**
 * Hero background (§7.5): the template's options as 9:16 thumbnails + the host's upload (photo or
 * video) with a focal-point picker. `path` = the section's `data.media`.
 */
export function HeroMediaField({ path, label }: { path: string; label: string }) {
  const { doc, template, update, assetUrl } = useEditor();
  // the design's names for its backgrounds are labels of the editor: in the UI's language, not the
  // invitation's
  const { t, fmt, locale: ui } = useUi();
  const u = t.editor.upload;
  const media = getAt(doc, path) as Media;
  const { run, progress, error } = useUploader();
  const uploadQuietly = useUpload();
  const [focal, setFocal] = useState(false);
  const [linking, setLinking] = useState(false);
  const art = placeholderArt(template.id);
  const isUpload = !template.hero.options.some((o) => o.media.src === media.src);
  const link = media.kind === 'video' ? parseVideoLink(media.src) : null;

  const onFiles = async ([file]: File[]) => {
    if (!file) return;
    // a video's still is read from the file while it uploads
    const still = file.type.startsWith('video/') ? captureVideoStill(file) : Promise.resolve(null);
    const res = await run(file);
    if (!res || res.kind === 'audio') return;
    let poster: AssetRef | null = null;
    if (res.kind === 'video') {
      const frame = await still;
      // no still (a codec this browser can't read, a failed upload) only means no poster
      if (frame)
        poster = await uploadQuietly(frame).then(
          (r) => r.ref,
          () => null,
        );
    }
    update(
      path,
      { kind: res.kind, src: res.ref, poster, focalPoint: { x: 0.5, y: 0.5 }, ...size(res) },
      null,
    );
    setFocal(true);
  };

  const onLink = async (v: VideoLink) => {
    const poster = (await youtubeStill(v)) ?? (await vimeoStill(v));
    update(path, { kind: 'video', src: canonicalVideoLink(v), poster, focalPoint: { x: 0.5, y: 0.5 } }, null);
    setLinking(false);
  };

  return (
    <FieldFrame path={path} label={label}>
      <div className="grid grid-cols-3 gap-2">
        {template.hero.options.map((o) => {
          const name = o.name[ui] ?? o.name.en ?? o.id;
          const poster =
            assetUrl(o.media.poster) ?? (o.media.kind === 'image' ? assetUrl(o.media.src) : null);
          return (
            <Thumb
              key={o.id}
              selected={o.media.src === media.src}
              onClick={() => update(path, structuredClone(o.media), null)}
              background={art.sky}
              url={poster}
              kind="image"
              caption={name}
              label={name}
            />
          );
        })}
        {link ? (
          // a YouTube / Vimeo video: its still; the player is always centered (no focal point)
          <Thumb
            selected
            onClick={() => setLinking(true)}
            url={assetUrl(media.poster)}
            kind="image"
            caption={link.provider === 'youtube' ? 'YouTube' : 'Vimeo'}
            label={u.videoLink}
          />
        ) : isUpload ? (
          <Thumb
            selected
            onClick={() => setFocal(true)}
            url={assetUrl(media.kind === 'video' ? (media.poster ?? media.src) : media.src)}
            kind={media.kind === 'video' && !media.poster ? 'video' : 'image'}
            caption={u.uploaded}
            label={u.focal}
          >
            <button
              type="button"
              onClick={() => setFocal(true)}
              className="absolute start-1.5 top-1.5 grid size-7 place-items-center rounded-full bg-surface/90 text-ink shadow-sm"
              aria-label={u.focal}
            >
              <Crosshair aria-hidden size={14} strokeWidth={1.75} />
            </button>
          </Thumb>
        ) : null}
        <UploadTile
          label={u.imageOrVideo}
          accept={`${IMAGE_TYPES},${VIDEO_TYPES}`}
          onFiles={(f) => void onFiles(f)}
          progress={progress}
          className="aspect-[9/16]"
        />
      </div>
      <Button
        variant="secondary"
        size="sm"
        icon={<Link2 />}
        className="mt-2 w-full"
        onClick={() => setLinking(true)}
      >
        {u.videoLink}
      </Button>
      {media.kind === 'video' && !link && isUpload ? <CaptionsField path={path} /> : null}
      {link?.start ? (
        <p className="mt-1.5 text-[12px] text-muted" data-testid="video-start">
          {fmt(u.videoLinkStart, { time: formatStartTime(link.start) })}
        </p>
      ) : null}
      {linking ? (
        <VideoLinkDialog
          initial={link ? media.src : ''}
          onSave={(v) => void onLink(v)}
          onClose={() => setLinking(false)}
        />
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-[12px] text-danger">
          {error}
        </p>
      ) : null}
      {focal && isUpload ? (
        <FocalPointDialog
          url={assetUrl(media.src)}
          kind={media.kind}
          value={media.focalPoint}
          onChange={(p) => update(`${path}.focalPoint`, p, `${path}.focalPoint`)}
          onClose={() => setFocal(false)}
        />
      ) : null}
    </FieldFrame>
  );
}

/** Paste a YouTube or Vimeo address → the hero plays that video (muted, looping, no controls). */
function VideoLinkDialog({
  initial,
  onSave,
  onClose,
}: {
  initial: string;
  onSave: (link: VideoLink) => void;
  onClose: () => void;
}) {
  const { t, fmt } = useUi();
  const u = t.editor.upload;
  const [value, setValue] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const pasted = parseVideoLink(value);
  const [saving, setSaving] = useState(false);
  const save = () => {
    const link = parseVideoLink(value);
    if (!link) return setInvalid(true);
    setSaving(true);
    onSave(link);
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={u.videoLinkTitle}
      description={u.videoLinkHelp}
      closeLabel={t.common.close}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button onClick={save} disabled={saving || !value.trim()}>
            {t.common.save}
          </Button>
        </>
      }
    >
      {/* noValidate: Enter checks the link as "Save" does (the app's words, a link without https taken),
          not with the browser's own URL check */}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!saving && value.trim()) save();
        }}
      >
        <Field
          label={u.videoLinkLabel}
          error={invalid ? u.videoLinkInvalid : undefined}
          help={pasted?.start ? fmt(u.videoLinkStart, { time: formatStartTime(pasted.start) }) : undefined}
        >
          <Input
            type="url"
            inputMode="url"
            dir="ltr"
            autoFocus
            placeholder="https://youtu.be/…"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setInvalid(false);
            }}
          />
        </Field>
      </form>
    </Dialog>
  );
}

/** Click the important part of the photo/video; it stays in frame (object-position) on every screen. */
export function FocalPointDialog({
  url,
  kind,
  value,
  onChange,
  onClose,
}: {
  url: string | null;
  kind: 'image' | 'video';
  value: { x: number; y: number };
  onChange: (p: { x: number; y: number }) => void;
  onClose: () => void;
}) {
  const { t } = useUi();
  const u = t.editor.upload;
  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const round = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
    onChange({ x: round((e.clientX - r.left) / r.width), y: round((e.clientY - r.top) / r.height) });
  };
  const nudge = (e: React.KeyboardEvent) => {
    const step = 0.05;
    // Physical arrows move the point physically (the picture isn't mirrored in RTL).
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const m = d[e.key];
    if (!m) return;
    e.preventDefault();
    const clamp = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
    onChange({ x: clamp(value.x + m[0]), y: clamp(value.y + m[1]) });
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={u.focalTitle}
      description={u.focalHelp}
      closeLabel={t.common.close}
      footer={<Button onClick={onClose}>{t.common.save}</Button>}
    >
      <div className="flex justify-center">
        <div
          role="group"
          tabIndex={0}
          aria-label={u.focal}
          onPointerDown={pick}
          onKeyDown={nudge}
          className="relative max-h-[60vh] cursor-crosshair overflow-hidden rounded-input bg-subtle outline-none focus-visible:shadow-ring"
          dir="ltr"
        >
          {url && kind === 'image' ? (
            <img src={url} alt="" draggable={false} className="block max-h-[60vh] w-auto select-none" />
          ) : url ? (
            <video src={url} muted playsInline preload="metadata" className="block max-h-[60vh] w-auto" />
          ) : (
            <div className="grid size-64 place-items-center text-muted">
              <ImageUp aria-hidden />
            </div>
          )}
          <span
            aria-hidden
            className="pointer-events-none absolute size-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_2px_rgba(0,0,0,.35)]"
            style={{ left: `${value.x * 100}%`, top: `${value.y * 100}%` }}
          />
          <span className="sr-only" aria-live="polite">
            {`${Math.round(value.x * 100)}% · ${Math.round(value.y * 100)}%`}
          </span>
        </div>
      </div>
    </Dialog>
  );
}

/** A single optional image (section illustration, share image): thumbnail + replace/remove, or upload. */
export function ImageField({ path, label, help }: { path: string; label: string; help?: ReactNode }) {
  const { doc, update, assetUrl } = useEditor();
  const { t } = useUi();
  const u = t.editor.upload;
  const ref = getAt(doc, path) as AssetRef | null;
  const { run, progress, error } = useUploader();
  const id = useId();
  const url = assetUrl(ref);
  const onFiles = async ([file]: File[]) => {
    if (!file) return;
    const res = await run(file);
    if (res?.kind === 'image') update(path, res.ref, null);
  };
  return (
    <FieldFrame path={path} label={label}>
      <div className="mb-1.5 text-[13px] font-semibold" id={`${id}l`}>
        {label}
      </div>
      <div className="flex items-center gap-3" aria-labelledby={`${id}l`} role="group">
        {ref ? (
          <>
            <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-input border border-line bg-subtle">
              {url ? (
                <img src={url} alt="" className="size-full object-cover" />
              ) : (
                <ImageUp aria-hidden size={18} className="text-faint" />
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <UploadTile
                variant="button"
                label={u.replace}
                accept={IMAGE_TYPES}
                onFiles={(f) => void onFiles(f)}
                progress={progress}
              />
              <Button variant="ghost" size="sm" icon={<Trash2 />} onClick={() => update(path, null, null)}>
                {u.remove}
              </Button>
            </div>
          </>
        ) : (
          <UploadTile
            label={u.image}
            accept={IMAGE_TYPES}
            onFiles={(f) => void onFiles(f)}
            progress={progress}
            className="h-16 w-full"
          />
        )}
      </div>
      {help ? <p className="mt-1.5 text-[12px] text-muted">{help}</p> : null}
      {error ? (
        <p role="alert" className="mt-1.5 text-[12px] text-danger">
          {error}
        </p>
      ) : null}
    </FieldFrame>
  );
}

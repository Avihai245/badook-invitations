'use client';

import {
  DndContext,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Copy,
  GripVertical,
  MoreHorizontal,
  Plus,
  Trash2,
} from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { IconButton, Menu, cn } from '@/components/app';
import { fmt } from '@/lib/i18n/app';
import { useUi } from '@/lib/i18n/client';
import { getAt, insertAt, moveAt, removeAt, uniqueId } from '../paths';
import { useEditor } from '../state/EditorProvider';

/**
 * A list inside a section form (venues, timeline, FAQ, gift links, RSVP questions…) — §9B.3-D:
 * collapsible cards with a grip (drag, or ⋯ → move up/down from the keyboard), a summary line and a
 * ⋯ menu (duplicate / delete); "+ add" at the bottom.
 */
export function ListEditor<T extends object>({
  path,
  summary,
  render,
  create,
  addLabel,
  max,
  min = 0,
  idBase = 'item',
  idKey = 'id',
  emptyText,
  hideAdd = false,
}: {
  /** document path of the array */
  path: string;
  summary: (item: T, index: number) => ReactNode;
  render: (item: T, index: number, itemPath: string) => ReactNode;
  create: (ids: string[]) => T;
  addLabel: string;
  max?: number;
  min?: number;
  idBase?: string;
  /** the field that names an item: `id`, or a select question option's `value` (which has no id) */
  idKey?: string;
  emptyText?: string;
  /** items are added elsewhere (e.g. gallery uploads) */
  hideAdd?: boolean;
}) {
  const { doc, apply, focusRequest } = useEditor();
  const { t } = useUi();
  const l = t.editor.list;
  const items = (getAt(doc, path) as T[] | undefined) ?? [];
  const idOf = (item: T) => String((item as Record<string, unknown>)[idKey]);
  const [open, setOpen] = useState<Set<string>>(() => new Set(items.length === 1 ? [idOf(items[0]!)] : []));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  // a stable id: dnd-kit's own counter differs between the server render and hydration
  const dndId = useId();

  // A focus request inside an item (preview click, publish issue) opens that item.
  useEffect(() => {
    if (!focusRequest?.path.startsWith(`${path}.`)) return;
    const index = Number(focusRequest.path.slice(path.length + 1).split('.')[0]);
    const item = items[index];
    if (item) setOpen((s) => (s.has(idOf(item)) ? s : new Set(s).add(idOf(item))));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a new request arrives
  }, [focusRequest]);

  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const add = () => {
    const item = create(items.map(idOf));
    apply((d) => insertAt(d, path, item), null);
    setOpen((s) => new Set(s).add(idOf(item)));
  };
  const duplicate = (index: number) => {
    const source = items[index]!;
    const copy = { ...structuredClone(source), [idKey]: uniqueId(idBase, items.map(idOf)) } as T;
    apply((d) => insertAt(d, path, copy, index + 1), null);
    setOpen((s) => new Set(s).add(idOf(copy)));
  };
  const move = (from: number, to: number) => apply((d) => moveAt(d, path, from, to), null);
  // an open item closes while it moves: the keyboard steps by the items' heights, and an open one is tall
  const onDragStart = ({ active }: DragStartEvent) =>
    setOpen((s) => {
      if (!s.has(String(active.id))) return s;
      const next = new Set(s);
      next.delete(String(active.id));
      return next;
    });
  // a screen reader hears the item's name and place, in the page's language (not dnd-kit's ids)
  const indexOf = (id: string | number) => items.findIndex((i) => idOf(i) === String(id));
  const nameOf = (id: string | number) => {
    const index = indexOf(id);
    if (index < 0) return '';
    const s = summary(items[index]!, index);
    return typeof s === 'string' && s.trim() ? s : fmt(l.item, { n: index + 1 });
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => fmt(l.dnd.picked, { name: nameOf(active.id) }),
    onDragOver: ({ active, over }) =>
      over
        ? fmt(l.dnd.over, { name: nameOf(active.id), n: indexOf(over.id) + 1, total: items.length })
        : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? fmt(l.dnd.dropped, { name: nameOf(active.id), n: indexOf(over.id) + 1, total: items.length })
        : undefined,
    onDragCancel: ({ active }) => fmt(l.dnd.cancelled, { name: nameOf(active.id) }),
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = items.findIndex((i) => idOf(i) === active.id);
    const to = items.findIndex((i) => idOf(i) === over.id);
    if (from >= 0 && to >= 0) move(from, to);
  };
  const full = max !== undefined && items.length >= max;

  return (
    <div className="flex flex-col gap-2">
      {items.length ? (
        <DndContext
          id={dndId}
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
          accessibility={{
            announcements,
            screenReaderInstructions: { draggable: l.dnd.instructions },
            // its live region beside the page, not inside the list (a list holds items only)
            container: typeof document === 'undefined' ? undefined : document.body,
          }}
        >
          <SortableContext items={items.map(idOf)} strategy={verticalListSortingStrategy}>
            <ul className="flex flex-col gap-2">
              {items.map((item, index) => (
                <SortableItem
                  key={idOf(item)}
                  id={idOf(item)}
                  summary={summary(item, index) || fmt(l.item, { n: index + 1 })}
                  open={open.has(idOf(item))}
                  onToggle={() => toggle(idOf(item))}
                  menu={[
                    ...(index > 0
                      ? [{ label: l.moveUp, icon: <ArrowUp />, onSelect: () => move(index, index - 1) }]
                      : []),
                    ...(index < items.length - 1
                      ? [{ label: l.moveDown, icon: <ArrowDown />, onSelect: () => move(index, index + 1) }]
                      : []),
                    ...(full
                      ? []
                      : [{ label: l.duplicate, icon: <Copy />, onSelect: () => duplicate(index) }]),
                    ...(items.length > min
                      ? [
                          { type: 'separator' as const },
                          {
                            label: l.delete,
                            icon: <Trash2 />,
                            danger: true,
                            onSelect: () => apply((d) => removeAt(d, `${path}.${index}`), null),
                          },
                        ]
                      : []),
                  ]}
                >
                  {render(item, index, `${path}.${index}`)}
                </SortableItem>
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      ) : (
        <p className="rounded-card border border-dashed border-line px-3 py-4 text-center text-[13px] text-muted">
          {emptyText ?? l.empty}
        </p>
      )}
      {hideAdd ? null : (
        <button
          type="button"
          onClick={add}
          disabled={full}
          className="flex h-9 items-center justify-center gap-1.5 rounded-btn border border-dashed border-line-strong text-[13px] font-semibold text-muted hover:bg-subtle hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus aria-hidden size={15} strokeWidth={1.75} />
          {full ? fmt(l.max, { max: max! }) : addLabel}
        </button>
      )}
    </div>
  );
}

function SortableItem({
  id,
  summary,
  open,
  onToggle,
  menu,
  children,
}: {
  id: string;
  summary: ReactNode;
  open: boolean;
  onToggle: () => void;
  menu: Parameters<typeof Menu>[0]['items'];
  children: ReactNode;
}) {
  const { t } = useUi();
  const l = t.editor.list;
  const bodyId = useId();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn('rounded-card border border-line bg-surface', isDragging && 'relative z-10 shadow-lg')}
    >
      <div className="flex h-11 items-center gap-1.5 ps-1.5 pe-1">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={l.drag}
          className="grid size-7 shrink-0 cursor-grab touch-none place-items-center rounded-[6px] text-faint hover:bg-subtle hover:text-muted active:cursor-grabbing"
        >
          <GripVertical aria-hidden size={16} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={bodyId}
          className="flex h-full min-w-0 flex-1 items-center gap-2 text-start text-[14px] font-medium"
        >
          <span className="min-w-0 flex-1 truncate">{summary}</span>
          <ChevronDown
            aria-hidden
            size={16}
            strokeWidth={1.75}
            className={cn('shrink-0 text-muted transition-transform', open && 'rotate-180')}
          />
        </button>
        <Menu
          trigger={
            <IconButton label={l.menu} size="sm">
              <MoreHorizontal />
            </IconButton>
          }
          items={menu}
        />
      </div>
      <div id={bodyId} hidden={!open} className="border-t border-line px-3 pt-3 pb-4">
        {open ? <div className="flex flex-col gap-3.5">{children}</div> : null}
      </div>
    </li>
  );
}

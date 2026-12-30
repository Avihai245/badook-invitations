/* eslint-disable @next/next/no-img-element -- small decorative pictures over the optimizer's addresses (imageAt), as the page's posters: next/image's runtime would be loaded for them */
import { Check, Heart, MapPin, Plus, Sparkles } from 'lucide-react';
import type { CSSProperties } from 'react';
import { imageAt } from '@/features/invitations/renderer/images';
import type { NewsDict } from './text.he';

type Text = NewsDict['scenes'];
const vars = (v: Record<`--${string}`, string | number>) => v as CSSProperties;

// ── seating: a request in words, understood, and everyone finds their seat ───────────────────────

const TABLES = [
  [100, 92],
  [540, 92],
  [100, 232],
  [246, 262],
  [394, 262],
  [540, 232],
] as const;
const SEATS = 8;
/** Who sits where: the color of each table's two halves (a family, a group of friends). */
const COLORS = [
  ['#c2557a', '#c2557a'],
  ['#3987e5', '#0e8f97'],
  ['#7c5cc4', '#a0703f'],
  ['#15803d', '#15803d'],
  ['#eb6834', '#3987e5'],
  ['#c98a12', '#c2557a'],
] as const;
/** The guests the request names: table, seat, and where the name stands beside it (clear of the others). */
const NAMED = [
  { key: 'grandma', table: 0, seat: 1, dx: 56, dy: 6 },
  { key: 'moshe', table: 2, seat: 5, dx: -14, dy: -24 },
  { key: 'rachel', table: 5, seat: 3, dx: 0, dy: 34 },
] as const;

const seatAt = (table: number, seat: number) => {
  const [x, y] = TABLES[table]!;
  const a = (seat / SEATS) * Math.PI * 2 - Math.PI / 8;
  return { x: Math.round(x + Math.cos(a) * 47), y: Math.round(y + Math.sin(a) * 47) };
};

export function SeatingScene({ s }: { s: Text }) {
  return (
    <div className="nx-seat">
      <div className="nx-ask">
        <Sparkles />
        <span>
          {s.ask.split(' ').map((word, i) => (
            <span key={i} className="nx-word" style={vars({ '--i': i })}>
              {word}{' '}
            </span>
          ))}
        </span>
      </div>
      <div className="nx-rules">
        {s.rules.map((rule, i) => (
          <span key={rule} style={vars({ '--i': i })}>
            <Check strokeWidth={3} />
            {rule}
          </span>
        ))}
      </div>
      <div className="nx-hall">
        <svg viewBox="0 0 640 372">
          <g className="nx-room">
            <rect x="210" y="14" width="220" height="42" rx="9" />
            <rect x="236" y="78" width="168" height="92" rx="9" strokeDasharray="6 5" />
            <text x="320" y="41">
              {s.stage}
            </text>
            <text x="320" y="130">
              {s.floor}
            </text>
          </g>
          {TABLES.map(([x, y], table) => (
            <g key={table}>
              {Array.from({ length: SEATS }, (_, seat) => {
                const at = seatAt(table, seat);
                return <circle key={seat} cx={at.x} cy={at.y} r="9" className="nx-chair" />;
              })}
              <circle cx={x} cy={y} r="31" className="nx-table" />
              <text x={x} y={y + 6} className="nx-num">
                {table + 1}
              </text>
            </g>
          ))}
          {/* the guests: waiting in a crowd at the bottom, then each to their seat */}
          {TABLES.map((_, table) =>
            Array.from({ length: SEATS }, (_, seat) => {
              const n = table * SEATS + seat;
              const at = seatAt(table, seat);
              const from = { x: 90 + ((n * 7) % 24) * 20, y: 345 + (n % 2) * 16 };
              return (
                <circle
                  key={n}
                  cx={at.x}
                  cy={at.y}
                  r="10"
                  fill={COLORS[table]![seat < SEATS / 2 ? 0 : 1]}
                  className="nx-guest"
                  style={vars({ '--dx': `${from.x - at.x}px`, '--dy': `${from.y - at.y}px`, '--i': table })}
                />
              );
            }),
          )}
          {NAMED.map(({ key, table, seat, dx, dy }) => {
            const at = seatAt(table, seat);
            return (
              <g key={key} className="nx-tag">
                <circle cx={at.x} cy={at.y} r="14" />
                <text x={at.x + dx} y={at.y + dy}>
                  {s[key]}
                </text>
              </g>
            );
          })}
          <g className="nx-tag">
            <circle cx={TABLES[3][0]} cy={TABLES[3][1]} r="62" />
            <text x={TABLES[3][0]} y={TABLES[3][1] - 70}>
              {s.army}
            </text>
          </g>
        </svg>
        <span className="nx-done">
          <Check strokeWidth={3} />
          {s.seated}
        </span>
      </div>
    </div>
  );
}

// ── the event's Instagram: stories, a photo, likes ───────────────────────────────────────────────

/** The designs' own illustrations stand for the guests' photos. */
const photo = (path: string) => imageAt(`/templates/${path}.webp`, 384, 60);
const PHOTOS = [
  photo('sunset-shore/scene-chuppah'),
  photo('gala-night/scene-champagne'),
  photo('spotlight-stage/scene-finale'),
];
const AROUND = [
  photo('forest-lights/scene-tables'),
  photo('gala-night/scene-terrace'),
  photo('paris-nights/scene-ring'),
];
const Photo = ({ src, className }: { src: string; className?: string }) => (
  <img src={src} alt="" width={941} height={1672} loading="lazy" decoding="async" className={className} />
);

export function GalleryScene({ s }: { s: Text }) {
  return (
    <div className="nx-insta">
      {AROUND.map((src) => (
        <span key={src} className="nx-print">
          <Photo src={src} />
          <Heart fill="currentColor" />
        </span>
      ))}
      <div className="hx-spot-phone nx-phone">
        <div className="hx-spot-screen nx-feed">
          <b className="nx-feed-name">{s.event}</b>
          <div className="nx-stories">
            <span>
              <i className="nx-me">
                <Plus strokeWidth={3} />
              </i>
              {s.you}
            </span>
            {s.people.map((name, i) => (
              <span key={name}>
                <i className="nx-ring" style={vars({ '--i': i })}>
                  <Photo src={i === 2 ? AROUND[2]! : PHOTOS[i]!} />
                </i>
                {name}
              </span>
            ))}
          </div>
          <div className="nx-post">
            {PHOTOS.map((src, i) => (
              <Photo key={src} src={src} className={`nx-shot nx-shot-${i}`} />
            ))}
            <Heart className="nx-burst" fill="currentColor" />
          </div>
          <div className="nx-likes">
            <Heart fill="currentColor" />
            <span className="hx-num" style={vars({ '--hx-n': 128 })} />
            {s.likes}
            <span className="nx-caption">{s.caption}</span>
          </div>
        </div>
      </div>
      <span className="nx-scan">
        <svg viewBox="0 0 21 21" shapeRendering="crispEdges">
          <path d={QR} />
        </svg>
        {s.scan}
      </span>
    </div>
  );
}

/** A picture of a QR code (it leads nowhere): three finder squares and a steady scatter of modules. */
const QR = (() => {
  const box = (x: number, y: number) =>
    `M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5zM${x + 2} ${y + 2}h3v3h-3z`;
  let d = box(0, 0) + box(14, 0) + box(0, 14);
  for (let y = 0; y < 21; y++)
    for (let x = 0; x < 21; x++) {
      const corner = (x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12);
      if (!corner && (x * 7 + y * 11 + x * y * 3) % 5 < 2) d += `M${x} ${y}h1v1h-1z`;
    }
  return d;
})();

// ── the way to the table: the hall's map, the route drawn, the table lit ─────────────────────────

const HALL = [
  [52, 70],
  [120, 52],
  [188, 70],
  [40, 138],
  [200, 138],
  [52, 206],
  [120, 222],
] as const;
/** Table 7's place among them, and the way there from the entrance. */
const MINE = [188, 206] as const;
const ROUTE = 'M120 300 V268 Q120 258 110 258 H94 Q84 258 84 248 V186 Q84 176 94 176 H178 Q188 176 188 180';
const NUMBERS = [1, 2, 3, 4, 5, 6, 8] as const;

function HallMap({ s }: { s: Text }) {
  return (
    <svg viewBox="0 0 240 324" preserveAspectRatio="xMidYMin meet">
      <rect x="8" y="6" width="224" height="296" rx="10" className="nx-floor" />
      <rect x="78" y="12" width="84" height="16" rx="4" className="nx-spot" />
      <text x="120" y="24" className="nx-small">
        {s.stage}
      </text>
      <rect x="88" y="96" width="64" height="58" rx="6" className="nx-spot" />
      <text x="120" y="128" className="nx-small">
        {s.floor}
      </text>
      {HALL.map(([x, y], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r="17" className="nx-other" />
          <text x={x} y={y + 5}>
            {NUMBERS[i]}
          </text>
        </g>
      ))}
      <path d={ROUTE} pathLength={1} className="nx-route" />
      <circle cx={MINE[0]} cy={MINE[1]} r="22" className="nx-pulse" />
      <circle cx={MINE[0]} cy={MINE[1]} r="22" className="nx-mine" />
      <text x={MINE[0]} y={MINE[1] + 7} className="nx-mine-num">
        7
      </text>
      <circle cx="120" cy="300" r="7" className="nx-here" />
      <text x="120" y="320" className="nx-small nx-here-text">
        {s.here}
      </text>
      <circle r="6" className="nx-walker" style={{ offsetPath: `path('${ROUTE}')` }} />
    </svg>
  );
}

export function WayScene({ s }: { s: Text }) {
  return (
    <div className="nx-walk">
      {/* the hall itself, lying behind the phone */}
      <div className="nx-ground">
        <HallMap s={s} />
      </div>
      <div className="hx-spot-phone nx-phone">
        <div className="hx-spot-screen nx-guide">
          <span className="nx-hello">{s.hello}</span>
          <span className="nx-label">{s.table}</span>
          <b className="nx-big">7</b>
          <HallMap s={s} />
        </div>
      </div>
      <span className="nx-dist">
        <MapPin />
        {s.distance}
      </span>
    </div>
  );
}

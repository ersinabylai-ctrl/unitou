import { t } from "../lib/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Briefcase,
  Copy,
  ExternalLink,
  Footprints,
  GraduationCap,
  LocateFixed,
  MapPin,
  Megaphone,
  Navigation,
  Printer,
  Search,
  Stethoscope,
  Utensils,
  X,
} from "lucide-react";
import { FLOOR_COUNT, placesOnFloor, parseRoom, type FloorKind, type FloorPlace } from "../lib/floors";
import { BUILDINGS, distanceM, routeLink } from "../lib/campus";

// Поэтажная схема главного корпуса А: 5 этажей, поиск кабинета, «Где я» и маршрут с расстоянием.
// Этаж браузер определить не может (GPS этажей не знает и внутри здания ошибается на десятки метров),
// поэтому «где я» — это QR-код на двери (ссылка …?room=А-218) или номер кабинета рядом.
// Схема условная: место на плане вычисляется по номеру кабинета (см. lib/floors.ts).

const KIND_ICON: Record<FloorKind, typeof Briefcase> = {
  office: Briefcase,
  dean: GraduationCap,
  health: Stethoscope,
  food: Utensils,
  service: Printer,
  study: GraduationCap,
};
const KIND_LABEL: Record<FloorKind, string> = {
  office: "Служба",
  dean: "Деканат",
  health: "Здоровье",
  food: "Еда",
  service: "Сервис",
  study: "Учёба",
};

function plural(n: number) {
  const d = n % 10,
    h = n % 100;
  if (d === 1 && h !== 11) return "место";
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return "места";
  return "мест";
}

const W = 1000;
const X0 = 30;
const CELLS = 20;
const CW = (W - 2 * X0) / CELLS;
const TOP = { y: 42, h: 120 };
const BOTTOM = { y: 218, h: 120 };
const CORR_Y = 190;
/** Примерно: ширина одного кабинета вдоль коридора ~6 м, подъём на этаж ~10 м пути и ~20 с. */
const M_PER_CELL = 6;
const FLOOR_M = 10;
const FLOOR_S = 20;
const WALK = 1.2; // м/с
/** Лестницы — предположительно в крыльях и в центре; уточним по планам эвакуации. */
const STAIRS = [X0 + CW / 2, W / 2, W - X0 - CW / 2];
const BUILDING_A = BUILDINGS.find((b) => b.id === "A")!;

type Spot = { floor: number; pos: number; code: string; label?: string; x?: number };

function cellAt(idx: number, top: boolean) {
  const row = top ? TOP : BOTTOM;
  return { idx, x: X0 + idx * CW, y: row.y, w: CW, h: row.h, cx: X0 + idx * CW + CW / 2, cy: row.y + row.h / 2, top };
}

/** Ячейка на схеме по двум последним цифрам номера: нечётные — сверху, чётные — снизу. */
function cellOf(pos: number) {
  const idx = Math.min(CELLS - 1, Math.max(0, Math.floor((Math.max(1, pos) - 1) / 2)));
  return cellAt(idx, pos % 2 === 1);
}

/** Раскладка известных кабинетов по ячейкам: если два номера попали в одну ячейку, второй сдвигаем в соседнюю. */
const LAYOUT = (() => {
  const m = new Map<string, { idx: number; top: boolean }>();
  for (let f = 1; f <= FLOOR_COUNT; f++) {
    const used = new Set<string>();
    for (const p of placesOnFloor(f)) {
      const r = p.room ? parseRoom(p.room) : null;
      if (!r) continue;
      const c = cellOf(r.pos);
      let idx = c.idx;
      for (let d = 1; used.has(`${c.top}-${idx}`) && d < CELLS; d++) {
        const right = c.idx + d;
        const left = c.idx - d;
        idx = right < CELLS && !used.has(`${c.top}-${right}`) ? right : left >= 0 ? left : idx;
      }
      used.add(`${c.top}-${idx}`);
      m.set(p.id, { idx, top: c.top });
    }
  }
  return m;
})();

function knownAt(floor: number, code: string) {
  return placesOnFloor(floor).find((p) => p.room && parseRoom(p.room)?.code === code) ?? null;
}

/** Ячейка точки: известный кабинет — по раскладке, любой другой — по номеру. */
function slot(s: Spot) {
  const k = s.code ? knownAt(s.floor, s.code) : null;
  const l = k ? LAYOUT.get(k.id) : null;
  return l ? cellAt(l.idx, l.top) : cellOf(s.pos);
}

const WING_X = { left: 130, right: 870 } as const;

function spotOfPlace(p: FloorPlace): Spot | null {
  if (p.room) {
    const r = parseRoom(p.room);
    return r ? { ...r, label: p.name } : null;
  }
  if (p.wing) return { floor: p.floor, pos: 0, code: "", label: p.name, x: WING_X[p.wing] };
  return null;
}

const xOf = (s: Spot) => s.x ?? slot(s).cx;
const side = (s: Spot) => (s.x != null ? "" : slot(s).top ? "по нечётной стороне" : "по чётной стороне");

function fmtM(m: number) {
  return `${Math.max(5, Math.round(m / 5) * 5)} ${t("м")}`;
}
function fmtTime(s: number) {
  const r = Math.max(10, Math.round(s / 10) * 10);
  const min = Math.floor(r / 60);
  const sec = r % 60;
  return min ? `${min} ${t("мин")}${sec ? ` ${sec} ${t("с")}` : ""}` : `${sec} ${t("с")}`;
}

interface Route {
  meters: number;
  seconds: number;
  stair: number | null;
  steps: { floor: number; text: string }[];
}

function buildRoute(a: Spot, b: Spot): Route {
  const ax = xOf(a);
  const bx = xOf(b);
  const toM = (px: number) => (Math.abs(px) / CW) * M_PER_CELL;
  const dir = (from: number, to: number) => (to > from ? t("к правому крылу") : t("к левому крылу"));
  const target = b.code ? `${b.code}${b.label ? ` (${t(b.label)})` : ""}` : t(b.label ?? "");
  if (a.floor === b.floor) {
    const m = toM(bx - ax);
    const steps = [
      m < 4
        ? { floor: a.floor, text: `${t("Нужное место рядом с вами")}: ${target}.` }
        : { floor: a.floor, text: `${t("Выйдите в коридор и идите")} ${dir(ax, bx)} ≈ ${fmtM(m)}${side(b) ? `, ${t(side(b))}` : ""} — ${target}.` },
    ];
    return { meters: m, seconds: m / WALK, stair: null, steps };
  }
  const stair = STAIRS.reduce((best, s) => (Math.abs(ax - s) + Math.abs(s - bx) < Math.abs(ax - best) + Math.abs(best - bx) ? s : best), STAIRS[0]);
  const m1 = toM(stair - ax);
  const m2 = toM(bx - stair);
  const floors = Math.abs(b.floor - a.floor);
  const where = stair === STAIRS[1] ? t("в центре") : stair < W / 2 ? t("в левом крыле") : t("в правом крыле");
  const meters = m1 + m2 + floors * FLOOR_M;
  return {
    meters,
    seconds: (m1 + m2) / WALK + floors * FLOOR_S,
    stair,
    steps: [
      { floor: a.floor, text: `${t("Идите к лестнице")} ${where} ≈ ${fmtM(m1)}.` },
      { floor: b.floor, text: `${b.floor > a.floor ? t("Поднимитесь") : t("Спуститесь")} ${t("на")} ${b.floor} ${t("этаж")} (${floors} ${floors === 1 ? t("пролёт") : t("пролёта")}).` },
      { floor: b.floor, text: `${t("Пройдите по коридору")} ≈ ${fmtM(m2)}${side(b) ? `, ${t(side(b))}` : ""} — ${target}.` },
    ],
  };
}

type Gps =
  | { state: "off" }
  | { state: "wait" }
  | { state: "far"; d: number; acc: number }
  | { state: "near"; d: number; acc: number }
  | { state: "error"; message: string };

export default function FloorPlan({ onReport }: { onReport?: (text: string) => void }) {
  // QR на двери кабинета ведёт на …#student-floors?room=А-218 — это «Вы здесь».
  const fromLink = (() => {
    try {
      const m = decodeURIComponent(location.hash).match(/room=([^&]+)/);
      return m ? parseRoom(m[1]) : null;
    } catch {
      return null;
    }
  })();
  const [floor, setFloor] = useState(fromLink?.floor ?? 1);
  const [selected, setSelected] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [hit, setHit] = useState<Spot | null>(null);
  const [here, setHere] = useState<Spot | null>(fromLink);
  const [hereInput, setHereInput] = useState("");
  const [hereMiss, setHereMiss] = useState(false);
  const [target, setTarget] = useState<Spot | null>(null);
  const [gps, setGps] = useState<Gps>({ state: "off" });
  const [copied, setCopied] = useState(false);
  const [miss, setMiss] = useState(false);

  const places = useMemo(() => placesOnFloor(floor), [floor]);
  const roomed = places.filter((p) => p.room && LAYOUT.has(p.id));
  const winged = places.filter((p) => !p.room && p.wing);
  const loose = places.filter((p) => !p.room && !p.wing);
  const sel = places.find((p) => p.id === selected) ?? null;
  const hitHere = hit && hit.floor === floor ? hit : null;
  const hitPlace = hitHere ? places.find((p) => p.room && parseRoom(p.room)?.code === hitHere.code) : null;
  const route = here && target ? buildRoute(here, target) : null;
  const canvas = useRef<HTMLDivElement>(null);
  // На телефоне схема шире экрана — прокручиваем к цели или к «Вы здесь».
  useEffect(() => {
    const el = canvas.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const focus = target?.floor === floor ? xOf(target) : here?.floor === floor ? slot(here).cx : null;
    if (focus == null) return;
    el.scrollTo({ left: (focus / W) * el.scrollWidth - el.clientWidth / 2, behavior: "smooth" });
  }, [floor, target, here]);

  function pick(p: FloorPlace | null) {
    setSelected(p?.id ?? null);
    const s = p ? spotOfPlace(p) : null;
    if (s) setTarget(s);
  }

  function search(e: React.FormEvent) {
    e.preventDefault();
    const text = q.trim();
    if (!text) return;
    const byName =
      text.length >= 3 ? [1, 2, 3, 4, 5].flatMap(placesOnFloor).find((p) => t(p.name).toLowerCase().includes(text.toLowerCase()) || p.name.toLowerCase().includes(text.toLowerCase())) : null;
    const r = parseRoom(text);
    setMiss(false);
    if (r) {
      const known = placesOnFloor(r.floor).find((p) => p.room && parseRoom(p.room)?.code === r.code);
      setHit(r);
      setFloor(r.floor);
      setSelected(known?.id ?? null);
      setTarget({ ...r, label: known?.name });
    } else if (byName) {
      setHit(null);
      setFloor(byName.floor);
      setSelected(byName.id);
      const s = spotOfPlace(byName);
      setTarget(s);
    } else setMiss(true);
  }

  function markHere(e: React.FormEvent) {
    e.preventDefault();
    const r = parseRoom(hereInput);
    if (!r) return setHereMiss(true);
    setHere(r);
    setHereMiss(false);
    setHereInput("");
    setFloor(r.floor);
  }

  function locate() {
    if (!("geolocation" in navigator)) return setGps({ state: "error", message: t("Браузер не поддерживает геолокацию.") });
    setGps({ state: "wait" });
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const d = distanceM({ lat: p.coords.latitude, lon: p.coords.longitude }, BUILDING_A);
        const acc = Math.round(p.coords.accuracy);
        setGps(d - acc / 2 > 80 ? { state: "far", d, acc } : { state: "near", d, acc });
      },
      (err) =>
        setGps({
          state: "error",
          message: err.code === err.PERMISSION_DENIED ? t("Доступ к геолокации запрещён в настройках браузера.") : t("Не удалось определить место. Попробуйте у окна или на улице."),
        }),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    );
  }

  function roomLink(code: string) {
    const base = location.href.split("#")[0];
    const role = location.hash.startsWith("#student") || !location.hash ? "#student-floors" : location.hash.split("?")[0];
    return `${base}${role}?room=${encodeURIComponent(code)}`;
  }
  async function copyLink(code: string) {
    try {
      await navigator.clipboard.writeText(roomLink(code));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* буфер обмена недоступен */
    }
  }

  function report(where: string) {
    onReport?.(`${t("Корпус А")}, ${floor} ${t("этаж")}${where ? `, ${where}` : ""}: `);
  }

  // Линия маршрута на просматриваемом этаже.
  const path = (() => {
    if (!route || !here || !target) return null;
    const pts: [number, number][] = [];
    if (here.floor === floor) {
      const c = slot(here);
      pts.push([c.cx, c.top ? c.y + c.h + 6 : c.y - 6], [c.cx, CORR_Y]);
      pts.push([route.stair ?? xOf(target), CORR_Y]);
    } else if (target.floor === floor && route.stair != null) pts.push([route.stair, CORR_Y]);
    if (target.floor === floor) {
      const tx = xOf(target);
      if (!pts.length) pts.push([tx, CORR_Y]);
      pts.push([tx, CORR_Y]);
      if (target.x == null) {
        const c = slot(target);
        pts.push([tx, c.top ? c.y + c.h - 14 : c.y + 14]);
      }
    }
    return pts.length > 1 ? pts.map((p) => p.join(",")).join(" ") : null;
  })();

  const targetCard = (
    name: string,
    code: string | undefined,
    spot: Spot | null,
  ) =>
    spot && here && route ? (
      <div className="fp-route">
        <div className="fp-route-head">
          <Footprints size={18} />
          <div>
            <b>{fmtM(route.meters)}</b>
            <span>≈ {fmtTime(route.seconds)} {t("пешком")}</span>
          </div>
        </div>
        <ol>
          {route.steps.map((s, i) => (
            <li key={i}>
              <button className={s.floor === floor ? "on" : ""} onClick={() => setFloor(s.floor)}>
                <i>{s.floor}</i> {s.text}
              </button>
            </li>
          ))}
        </ol>
        <small>{t("Расстояние примерное: по схеме, около 6 м на кабинет.")}</small>
      </div>
    ) : spot && !here ? (
      <p className="fp-hint"><MapPin size={14} /> {t("Отметьте, где вы, — покажем путь до")} {code || t(name)}.</p>
    ) : null;

  return (
    <div className="fp">
      <section className="panel fp-main">
        <div className="fp-head">
          <div>
            <h2>{t("Главный корпус А")}</h2>
            <small>{t("ул. Ломова, 64 · 5 этажей")}</small>
          </div>
          <form className="fp-search" onSubmit={search}>
            <Search size={16} />
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setMiss(false);
              }}
              placeholder={t("Куда нужно: А-332, 218, психолог")}
              aria-label={t("Найти кабинет")}
            />
            {q && (
              <button type="button" className="fp-clear" aria-label={t("Очистить")} onClick={() => { setQ(""); setHit(null); setMiss(false); }}>
                <X size={14} />
              </button>
            )}
            <button className="button primary" type="submit">{t("Найти")}</button>
          </form>
        </div>
        {miss && <p className="fp-miss">{t("Не нашли. Введите номер кабинета (например, А-332 или 218) или название места.")}</p>}

        <div className={`fp-here ${here ? "set" : ""}`}>
          {here ? (
            <>
              <span className="fp-me-dot" />
              <p>
                <b>{t("Вы здесь")}:</b> {here.code}, {here.floor} {t("этаж")}
              </p>
              <button className="fp-src" onClick={() => setFloor(here.floor)}>{t("Показать")}</button>
              <button className="fp-src" onClick={() => setHere(null)}>{t("Изменить")}</button>
            </>
          ) : (
            <>
              <p><b>{t("Где вы?")}</b> {t("Отсканируйте QR на двери или введите кабинет рядом с вами.")}</p>
              <form onSubmit={markHere}>
                <input
                  value={hereInput}
                  onChange={(e) => { setHereInput(e.target.value); setHereMiss(false); }}
                  placeholder={t("Я у кабинета…")}
                  aria-label={t("Кабинет рядом с вами")}
                />
                <button className="button secondary" type="submit"><MapPin size={14} /> {t("Я здесь")}</button>
              </form>
              <button className="button secondary fp-gps" onClick={locate} disabled={gps.state === "wait"}>
                <LocateFixed size={14} /> {gps.state === "wait" ? t("Ищем…") : t("Я у корпуса?")}
              </button>
            </>
          )}
          {hereMiss && <p className="fp-miss">{t("Нужен номер кабинета, например 218 или А-332.")}</p>}
          {!here && gps.state === "far" && (
            <p className="fp-gps-note">
              {t("Вы в")} {fmtM(gps.d)} {t("от корпуса А")} (±{gps.acc} {t("м")}).{" "}
              <a href={routeLink(BUILDING_A)} target="_blank" rel="noreferrer"><Navigation size={12} /> {t("Маршрут в 2ГИС")}</a>
            </p>
          )}
          {!here && gps.state === "near" && (
            <p className="fp-gps-note">{t("Вы у корпуса А или внутри. Этаж телефон определить не может — введите кабинет рядом или отсканируйте QR на двери.")}</p>
          )}
          {!here && gps.state === "error" && <p className="fp-miss">{gps.message}</p>}
        </div>

        <div className="fp-body">
          <div className="fp-floors" role="tablist" aria-label={t("Этажи")}>
            {Array.from({ length: FLOOR_COUNT }, (_, i) => FLOOR_COUNT - i).map((f) => {
              const count = placesOnFloor(f).length;
              return (
                <button
                  key={f}
                  role="tab"
                  aria-selected={floor === f}
                  className={`fp-floor ${floor === f ? "on" : ""}`}
                  onClick={() => { setFloor(f); setSelected(null); }}
                >
                  <b>{f}</b>
                  <span>{t("этаж")}</span>
                  <small>{count ? `${count} ${t(plural(count))}` : "—"}</small>
                  <em className="fp-badges">
                    {here?.floor === f && <i className="me" title={t("Вы здесь")}>{t("вы")}</i>}
                    {target?.floor === f && <i className="goal" title={t("Цель")}>★</i>}
                  </em>
                </button>
              );
            })}
          </div>

          <div className="fp-canvas" ref={canvas}>
            <svg viewBox={`0 0 ${W} 380`} role="img" aria-label={`${t("Схема")} ${floor} ${t("этажа")}`}>
              <rect className="fp-shell" x="16" y="30" width={W - 32} height="320" rx="20" />
              <rect className="fp-wing" x="22" y="36" width="210" height="308" rx="16" />
              <rect className="fp-wing" x={W - 232} y="36" width="210" height="308" rx="16" />
              {Array.from({ length: CELLS }, (_, i) => (
                <g key={i}>
                  <rect className="fp-cell" x={X0 + i * CW + 2} y={TOP.y} width={CW - 4} height={TOP.h} rx="6" />
                  <rect className="fp-cell" x={X0 + i * CW + 2} y={BOTTOM.y} width={CW - 4} height={BOTTOM.h} rx="6" />
                </g>
              ))}
              {roomed.map((p) => {
                const l = LAYOUT.get(p.id)!;
                const c = cellAt(l.idx, l.top);
                const on = selected === p.id;
                const isGoal = target?.floor === floor && target.code && p.room && parseRoom(p.room)?.code === target.code;
                return (
                  <g
                    key={p.id}
                    className={`fp-room kind-${p.kind} ${on ? "on" : ""} ${isGoal ? "goal" : ""}`}
                    onClick={() => pick(on ? null : p)}
                    role="button"
                    tabIndex={0}
                    aria-label={`${p.room} ${t(p.name)}`}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") pick(on ? null : p); }}
                  >
                    <rect x={c.x + 2} y={c.y} width={c.w - 4} height={c.h} rx="6" />
                    <text className="code" x={c.cx} y={c.top ? c.y + 18 : c.y + c.h - 8} textAnchor="middle">{p.room}</text>
                    <text className="name" transform={`translate(${c.cx + 4} ${c.top ? c.y + 28 : c.y + 4}) rotate(90)`}>{t(p.short)}</text>
                  </g>
                );
              })}
              <rect className="fp-corridor" x={X0} y="170" width={W - 2 * X0} height="40" rx="8" />
              <text className="fp-label" x={W / 2 + 90} y="196" textAnchor="middle">{t("коридор")}</text>
              {STAIRS.map((x) => (
                <g key={x} className="fp-stair" transform={`translate(${x} ${CORR_Y})`}>
                  <rect x="-13" y="-13" width="26" height="26" rx="6" />
                  <path d="M-7 7 h5 v-5 h5 v-5 h5" />
                </g>
              ))}
              <text className="fp-label wing" x="127" y="24" textAnchor="middle">{t("левое крыло")}</text>
              <text className="fp-label wing" x={W - 127} y="24" textAnchor="middle">{t("правое крыло")}</text>
              <text className="fp-floor-big" x={W / 2} y="372" textAnchor="middle">{floor} {t("этаж")}</text>

              {path && <polyline className="fp-path" points={path} />}

              {hitHere && (() => {
                if (hitPlace) return null;
                const c = slot(hitHere);
                return (
                  <g className="fp-hit">
                    <rect x={c.x + 2} y={c.y} width={c.w - 4} height={c.h} rx="6" />
                    <text x={c.cx} y={c.top ? c.y + 18 : c.y + c.h - 8} textAnchor="middle">{hitHere.code}</text>
                  </g>
                );
              })()}

              {winged.map((p) => {
                const x = WING_X[p.wing!];
                const on = selected === p.id;
                return (
                  <g key={p.id} className={`fp-chip kind-${p.kind} ${on ? "on" : ""}`} onClick={() => pick(on ? null : p)} role="button" tabIndex={0} aria-label={t(p.name)}>
                    <rect x={x - 52} y={CORR_Y - 13} width="104" height="26" rx="13" />
                    <text x={x} y={CORR_Y + 5} textAnchor="middle">{t(p.short)}</text>
                  </g>
                );
              })}

              {target && target.floor === floor && target.x == null && (() => {
                const c = slot(target);
                const y = c.top ? c.y - 2 : c.y + c.h + 2;
                return (
                  <g className="fp-goal" transform={`translate(${c.cx} ${y})`}>
                    <rect x="-34" y={c.top ? -24 : 0} width="68" height="24" rx="12" />
                    <text y={c.top ? -7 : 17} textAnchor="middle">{t("ЦЕЛЬ")}</text>
                  </g>
                );
              })()}

              {here && here.floor === floor && (() => {
                const c = slot(here);
                const y = c.top ? c.y + c.h + 6 : c.y - 6;
                return (
                  <g className="fp-me" transform={`translate(${c.cx} ${y})`}>
                    <circle className="halo" r="24" />
                    <circle r="16" />
                    <text y="4" textAnchor="middle">{t("ВЫ")}</text>
                  </g>
                );
              })()}
            </svg>
          </div>
        </div>

        <div className="fp-key" aria-label={t("Обозначения")}>
          <span><i className="sw kind-dean" /> {t("Деканат")}</span>
          <span><i className="sw kind-office" /> {t("Служба")}</span>
          <span><i className="sw kind-health" /> {t("Здоровье")}</span>
          <span><i className="sw kind-food" /> {t("Еда и сервис")}</span>
          <span><i className="sw kind-study" /> {t("Учёба")}</span>
          <span><i className="sw blank" /> {t("Кабинет, о котором пока нет данных")}</span>
          <span><i className="me">{t("ВЫ")}</i> {t("Вы здесь")}</span>
          <span><i className="goal">{t("ЦЕЛЬ")}</i> {t("Куда идёте")}</span>
          <span><i className="path" /> {t("Путь")}</span>
          <span><i className="stair" /> {t("Лестница (примерно)")}</span>
        </div>

        <div className="fp-legend">
          {roomed.length === 0 && !winged.length && !loose.length && (
            <div className="fp-empty">
              <strong>{t("На этом этаже мы пока не знаем ни одного кабинета")}</strong>
              <p>{t("На сайте университета и в 2ГИС их нет. Знаете, что здесь? Напишите — добавим на схему.")}</p>
              {onReport && (
                <button className="button secondary" onClick={() => onReport(`${t("Предлагаю добавить на схему")} ${floor} ${t("этажа корпуса А")}: `)}>
                  <Megaphone size={15} /> {t("Подсказать")}
                </button>
              )}
            </div>
          )}
          {[...roomed, ...winged].map((p) => {
            const Icon = KIND_ICON[p.kind];
            return (
              <button key={p.id} className={`fp-item ${selected === p.id ? "on" : ""}`} onClick={() => pick(selected === p.id ? null : p)}>
                <i className={`kind-${p.kind}`}><Icon size={14} /></i>
                <span>
                  <b>{t(p.name)}</b>
                  <small>{p.room ?? (p.wing === "right" ? t("правое крыло") : t("левое крыло"))}</small>
                </span>
              </button>
            );
          })}
          {loose.length > 0 && (
            <div className="fp-loose">
              <strong>{t("Ещё на этаже (место не указано)")}</strong>
              {loose.map((p) => (
                <button key={p.id} className={selected === p.id ? "on" : ""} onClick={() => pick(selected === p.id ? null : p)}>
                  {t(p.name)}
                </button>
              ))}
            </div>
          )}
        </div>
        <p className="source-note">
          {t("Номера кабинетов и этажи — с tou.edu.kz и 2ГИС. Поэтажного плана в открытом доступе нет, поэтому расположение на схеме условное: первая цифра номера — этаж, последние две — место вдоль коридора. Лестницы показаны примерно.")}
        </p>
      </section>

      <aside className="panel fp-side">
        {sel ? (
          <>
            <span className={`fp-kind kind-${sel.kind}`}>{t(KIND_LABEL[sel.kind])}</span>
            <h3>{t(sel.name)}</h3>
            <div className="fp-where">
              <span className="room-code">{sel.room ?? "—"}<small>{floor} {t("этаж")}</small></span>
              <p>{t(sel.what)}</p>
            </div>
            {targetCard(sel.name, sel.room, spotOfPlace(sel))}
            {!sel.room && !sel.wing && <p className="fp-hint"><MapPin size={14} /> {t("Точное место на этаже не указано — поднимитесь на")} {sel.floor} {t("этаж")}.</p>}
            <div className="fp-links">
              <a className="fp-src" href={sel.source} target="_blank" rel="noreferrer"><ExternalLink size={13} /> {t("Источник")}</a>
              {sel.room && (
                <button className="fp-src" onClick={() => copyLink(sel.room!)}>
                  <Copy size={13} /> {copied ? t("Ссылка скопирована") : t("Ссылка для QR на двери")}
                </button>
              )}
              {sel.room && <button className="fp-src" onClick={() => { const r = parseRoom(sel.room!); if (r) setHere(r); }}><MapPin size={13} /> {t("Я здесь")}</button>}
            </div>
            {onReport && (
              <button className="button primary" onClick={() => report(sel.room ? `${t("каб.")} ${sel.room} (${t(sel.name)})` : t(sel.name))}>
                <Megaphone size={15} /> {t("Сообщить о проблеме здесь")}
              </button>
            )}
          </>
        ) : hitHere ? (
          <>
            <span className="fp-kind">{t("Кабинет")}</span>
            <h3>{hitHere.code}</h3>
            <p className="sp-muted">
              {hitPlace ? t(hitPlace.name) : t("Этого кабинета нет в нашем справочнике. На схеме — примерное место по номеру.")}
            </p>
            {targetCard(hitHere.code, hitHere.code, hitHere)}
            <div className="fp-links">
              <button className="fp-src" onClick={() => copyLink(hitHere.code)}>
                <Copy size={13} /> {copied ? t("Ссылка скопирована") : t("Ссылка для QR на двери")}
              </button>
              <button className="fp-src" onClick={() => setHere(hitHere)}><MapPin size={13} /> {t("Я здесь")}</button>
            </div>
            {onReport && (
              <button className="button primary" onClick={() => report(`${t("каб.")} ${hitHere.code}`)}>
                <Megaphone size={15} /> {t("Сообщить о проблеме здесь")}
              </button>
            )}
          </>
        ) : target && route ? (
          <>
            <span className="fp-kind">{t("Маршрут")}</span>
            <h3>{target.code || t(target.label ?? "")}</h3>
            {targetCard(target.label ?? "", target.code, target)}
          </>
        ) : here ? (
          <>
            <span className="fp-kind">{t("Вы здесь")}</span>
            <h3>{here.code}, {here.floor} {t("этаж")}</h3>
            <p className="sp-muted">{t("Теперь найдите, куда нужно, — покажем путь, расстояние и время.")}</p>
            {onReport && (
              <button className="button secondary" onClick={() => report(`${t("каб.")} ${here.code}`)}>
                <Megaphone size={15} /> {t("Сообщить о проблеме здесь")}
              </button>
            )}
          </>
        ) : (
          <>
            <span className="fp-kind">{floor} {t("этаж")}</span>
            <h3>{t("Выберите место на схеме")}</h3>
            <p className="sp-muted">{t("Или найдите кабинет по номеру. Сломалась дверь, холодно в аудитории, не работает розетка — отметьте место, и служба поймёт, куда идти.")}</p>
            {onReport && (
              <button className="button secondary" onClick={() => report("")}>
                <Megaphone size={15} /> {t("Сообщить о проблеме на этаже")}
              </button>
            )}
          </>
        )}
      </aside>
    </div>
  );
}

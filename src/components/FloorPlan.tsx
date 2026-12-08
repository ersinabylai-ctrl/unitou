import { t } from "../lib/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Footprints, MapPin, Megaphone, Navigation, Search, X } from "lucide-react";
import { FLOOR_COUNT, FLOOR_PLACES } from "../lib/floors";
import { FLOOR_PLANS, type PlanRoom } from "../lib/floorPlans";

// Карта главного корпуса А на настоящих планах этажей (SVG от команды 03, public/floors/).
// Поиск по номеру кабинета или названию места, «Вы здесь» (номер рядом, нажатие на план или QR-ссылка …?room=332),
// цель на плане, ближайший туалет и подсказка, куда идти. Этаж браузер определить не может, поэтому «где я» — кабинет рядом.

interface Spot {
  floor: number;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const ALL: Spot[] = FLOOR_PLANS.flatMap((f) => f.rooms.map(([label, x, y, w, h]: PlanRoom) => ({ floor: f.floor, label, x, y, w, h })));

/** «a-332», «А332», «332» → «332»; «115Б» → «115б»; «А1-116» остаётся блоком «А1-116». */
function key(s: string) {
  const v = s.trim().toUpperCase().replace(/A/g, "А").replace(/\s+/g, "").replace(/^КАБ(ИНЕТ)?\.?/, "");
  return v;
}
function bare(s: string) {
  return key(s).replace(/^А-?(?=\d{3})/, "");
}

function findRoom(input: string): Spot | null {
  const k = key(input);
  if (!k) return null;
  return (
    ALL.find((r) => key(r.label) === k) ??
    ALL.find((r) => bare(r.label) === bare(k)) ??
    ALL.find((r) => r.label !== "WC" && bare(r.label).startsWith(bare(k)) && /\d{3}/.test(bare(k))) ??
    null
  );
}

/** Поиск по названию места («психолог», «деканат») через справочник lib/floors.ts. */
function findPlace(input: string) {
  const q = input.trim().toLowerCase();
  if (q.length < 3) return null;
  const p = FLOOR_PLACES.find((x) => x.name.toLowerCase().includes(q) || x.short.toLowerCase().includes(q));
  if (!p) return null;
  const spot = p.room ? findRoom(p.room) : null;
  return { place: p, spot };
}

function floorWord(n: number) {
  return `${n} ${t("этаж")}`;
}

export default function FloorPlan({ onReport }: { onReport?: (text: string) => void }) {
  const fromLink = (() => {
    try {
      const m = decodeURIComponent(location.hash).match(/room=([^&]+)/);
      return m ? findRoom(m[1]) : null;
    } catch {
      return null;
    }
  })();
  const [floor, setFloor] = useState(fromLink?.floor ?? 1);
  const [q, setQ] = useState("");
  const [miss, setMiss] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [here, setHere] = useState<Spot | null>(fromLink);
  const [hereInput, setHereInput] = useState("");
  const [hereMiss, setHereMiss] = useState(false);
  const [target, setTarget] = useState<Spot | null>(null);
  const [selected, setSelected] = useState<Spot | null>(null);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const plan = FLOOR_PLANS.find((f) => f.floor === floor)!;
  const rooms = useMemo(() => ALL.filter((r) => r.floor === floor), [floor]);
  const pins = useMemo(
    () =>
      FLOOR_PLACES.map((p) => ({ p, s: p.room ? findRoom(p.room) : null })).filter(
        (x): x is { p: (typeof FLOOR_PLACES)[number]; s: Spot } => !!x.s && x.s.floor === floor,
      ),
    [floor],
  );
  const wide = plan.w / plan.h > 3;

  // Широкие этажи прокручиваются: держим в кадре цель или «Вы здесь».
  useEffect(() => {
    const el = box.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const focus = target?.floor === floor ? target : here?.floor === floor ? here : selected?.floor === floor ? selected : null;
    if (!focus) return;
    el.scrollTo({ left: (focus.x / plan.w) * el.scrollWidth - el.clientWidth / 2, behavior: "smooth" });
  }, [floor, target, here, selected, plan.w]);

  function go(s: Spot) {
    setTarget(s);
    setSelected(s);
    setFloor(here && here.floor !== s.floor ? here.floor : s.floor);
  }

  function search(e: React.FormEvent) {
    e.preventDefault();
    setMiss(false);
    setNote(null);
    const r = findRoom(q);
    if (r) return go(r);
    const pl = findPlace(q);
    if (pl?.spot) {
      setNote(`${pl.place.name}: ${pl.place.what}`);
      return go(pl.spot);
    }
    if (pl) {
      setNote(`${pl.place.name}${pl.place.room ? `, ${pl.place.room}` : ""}, ${floorWord(pl.place.floor)}. ${t("Точное место на плане не отмечено.")}`);
      setFloor(pl.place.floor);
      return;
    }
    setMiss(true);
  }

  function markHere(e: React.FormEvent) {
    e.preventDefault();
    const r = findRoom(hereInput);
    if (!r) return setHereMiss(true);
    setHere(r);
    setHereMiss(false);
    setFloor(r.floor);
  }

  function nearestWc() {
    const from = here ?? selected ?? null;
    const fl = from?.floor ?? floor;
    const wcs = ALL.filter((r) => r.label === "WC" && r.floor === fl);
    const list = wcs.length ? wcs : ALL.filter((r) => r.label === "WC");
    if (!list.length) return;
    const best = from
      ? list.reduce((a, b) => (Math.hypot(a.x - from.x, a.y - from.y) <= Math.hypot(b.x - from.x, b.y - from.y) ? a : b))
      : list[0];
    setNote(t("Ближайший туалет отмечен на плане."));
    go(best);
  }

  function roomLink(label: string) {
    const base = location.href.split("#")[0];
    const role = location.hash.startsWith("#student") || !location.hash ? "#student-floors" : location.hash.split("?")[0];
    return `${base}${role}?room=${encodeURIComponent(label)}`;
  }
  async function copyLink(label: string) {
    try {
      await navigator.clipboard.writeText(roomLink(label));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* буфер обмена недоступен */
    }
  }

  const name = (s: Spot) => (s.label === "WC" ? t("Туалет") : `${t("Кабинет")} ${s.label}`);

  // Подсказка пути: этаж, лестница и сторона корпуса.
  const hint = (() => {
    if (!here || !target) return null;
    if (here.floor === target.floor && here.label === target.label) return t("Вы уже на месте.");
    const side = (s: Spot) => {
      const p = FLOOR_PLANS.find((f) => f.floor === s.floor)!;
      const r = s.x / p.w;
      return r < 0.34 ? t("в левой части корпуса") : r > 0.66 ? t("в правой части корпуса") : t("в середине корпуса");
    };
    if (here.floor === target.floor) {
      const dir = target.x > here.x ? t("направо") : t("налево");
      return `${t("Цель на этом же этаже")}: ${t("идите по коридору")} ${dir}, ${name(target).toLowerCase()} ${side(target)}.`;
    }
    const up = target.floor > here.floor;
    return `${up ? t("Поднимитесь") : t("Спуститесь")} ${t("по ближайшей лестнице на")} ${floorWord(target.floor)}. ${name(target)} ${side(target)}.`;
  })();

  const pct = (s: Spot) => ({
    left: `${((s.x - s.w / 2) / plan.w) * 100}%`,
    top: `${((s.y - s.h / 2) / plan.h) * 100}%`,
    width: `${(s.w / plan.w) * 100}%`,
    height: `${(s.h / plan.h) * 100}%`,
  });
  const dot = (s: Spot) => ({ left: `${(s.x / plan.w) * 100}%`, top: `${(s.y / plan.h) * 100}%` });
  const above = (s: Spot) => ({ left: `${(s.x / plan.w) * 100}%`, top: `${((s.y - s.h / 2) / plan.h) * 100}%` });
  const sameFloorLine = here && target && here.floor === floor && target.floor === floor && here.label !== target.label;

  return (
    <div className="fp">
      <section className="panel fp-main">
        <div className="fp-head">
          <div>
            <h2>{t("Главный корпус А")}</h2>
            <small>{t("ул. Ломова, 64, 5 этажей. Планы этажей предоставила команда 03")}</small>
          </div>
          <form className="fp-search" onSubmit={search}>
            <Search size={16} />
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setMiss(false);
              }}
              placeholder={t("Куда нужно: 332, А-332, 115б, психолог")}
              aria-label={t("Найти кабинет")}
            />
            {q && (
              <button type="button" className="fp-clear" aria-label={t("Очистить")} onClick={() => { setQ(""); setTarget(null); setNote(null); setMiss(false); }}>
                <X size={14} />
              </button>
            )}
            <button className="button primary" type="submit">{t("Найти")}</button>
          </form>
        </div>
        {miss && <p className="fp-miss">{t("Не нашли. Введите номер кабинета (например, 332 или 115б) или название места.")}</p>}

        <div className={`fp-here ${here ? "set" : ""}`}>
          {here ? (
            <>
              <span className="fp-me-dot" />
              <p>
                <b>{t("Вы здесь")}:</b> {name(here)}, {floorWord(here.floor)}
              </p>
              <button className="fp-src" onClick={() => setFloor(here.floor)}>{t("Показать")}</button>
              <button className="fp-src" onClick={() => setHere(null)}>{t("Изменить")}</button>
            </>
          ) : (
            <>
              <p><b>{t("Где вы?")}</b> {t("Введите кабинет рядом с вами или нажмите на него на плане.")}</p>
              <form onSubmit={markHere}>
                <input
                  value={hereInput}
                  onChange={(e) => { setHereInput(e.target.value); setHereMiss(false); }}
                  placeholder={t("Я у кабинета…")}
                  aria-label={t("Кабинет рядом с вами")}
                />
                <button className="button secondary" type="submit"><MapPin size={14} /> {t("Я здесь")}</button>
              </form>
            </>
          )}
          <button className="button secondary" onClick={nearestWc}>{t("Туалет")}</button>
          {hereMiss && <p className="fp-miss">{t("Такого кабинета нет на планах. Пример: 218 или 332.")}</p>}
        </div>

        {(hint || note) && (
          <div className="fp-route">
            <div className="fp-route-head">
              <Footprints size={18} />
              <b>{target ? name(target) : t("Маршрут")}{target ? `, ${floorWord(target.floor)}` : ""}</b>
            </div>
            {note && <p>{note}</p>}
            {hint && <p>{hint}</p>}
            {target && here && target.floor !== here.floor && (
              <button className="button secondary" onClick={() => setFloor(floor === target.floor ? here.floor : target.floor)}>
                <Navigation size={14} /> {floor === target.floor ? t("Показать мой этаж") : t("Показать этаж цели")}
              </button>
            )}
          </div>
        )}

        <div className="fp-tabs" role="tablist" aria-label={t("Этаж")}>
          {Array.from({ length: FLOOR_COUNT }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              role="tab"
              aria-selected={floor === n}
              className={`fp-tab ${floor === n ? "on" : ""}`}
              onClick={() => setFloor(n)}
            >
              {floorWord(n)}
              {here?.floor === n && <span className="fp-tab-me" title={t("Вы здесь")} />}
              {target?.floor === n && <span className="fp-tab-goal" title={t("Цель")} />}
            </button>
          ))}
        </div>

        <div className={`fp-plan-box ${wide ? "wide" : ""}`} ref={box}>
          <div className="fp-plan" style={{ aspectRatio: `${plan.w} / ${plan.h}` }}>
            <img src={`${import.meta.env.BASE_URL}floors/floor${floor}.svg`} alt={`${t("План")} ${floorWord(floor)}`} draggable={false} />
            {rooms.map((r) => (
              <button
                key={`${r.label}-${r.x}`}
                className={`fp-room ${r.label === "WC" ? "wc" : ""} ${selected === r ? "sel" : ""} ${target === r ? "goal" : ""} ${here === r ? "me" : ""}`}
                style={pct(r)}
                aria-label={name(r)}
                title={name(r)}
                onClick={() => setSelected(r)}
              />
            ))}
            {pins.filter(({ s }) => s !== target && s !== here).map(({ p, s }) => (
              <span key={p.id} className="fp-pin" style={dot(s)}>{p.short}</span>
            ))}
            {sameFloorLine && (
              <svg className="fp-line" viewBox={`0 0 ${plan.w} ${plan.h}`} preserveAspectRatio="none" aria-hidden="true">
                <line x1={here!.x} y1={here!.y} x2={target!.x} y2={target!.y} />
              </svg>
            )}
            {here?.floor === floor && <span className="fp-mark me" style={above(here)}>{t("Вы")}</span>}
            {target?.floor === floor && <span className="fp-mark goal" style={above(target)}>{t("Цель")}</span>}
          </div>
        </div>
        <p className="fp-legend">
          <span className="fp-mark me static">{t("Вы")}</span> {t("вы здесь")}
          <span className="fp-mark goal static">{t("Цель")}</span> {t("куда идёте")}
          <span>{t("Нажмите на кабинет на плане, чтобы выбрать его.")}</span>
        </p>

        {selected && selected.floor === floor && (
          <div className="fp-card">
            <div>
              <b>{name(selected)}</b>
              <small>{t("Корпус А")}, {floorWord(selected.floor)}</small>
            </div>
            <div className="fp-card-acts">
              <button className="button primary" onClick={() => go(selected)}><Navigation size={14} /> {t("Сюда")}</button>
              <button className="button secondary" onClick={() => { setHere(selected); }}><MapPin size={14} /> {t("Я здесь")}</button>
              {onReport && (
                <button className="button secondary" onClick={() => onReport(`${t("Корпус А")}, ${floorWord(selected.floor)}, ${name(selected).toLowerCase()}: `)}>
                  <Megaphone size={14} /> {t("Сообщить о проблеме")}
                </button>
              )}
              <button className="button secondary" onClick={() => copyLink(selected.label)}><Copy size={14} /> {copied ? t("Ссылка скопирована") : t("Ссылка для QR")}</button>
              <button className="fp-clear" aria-label={t("Закрыть")} onClick={() => setSelected(null)}><X size={14} /></button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

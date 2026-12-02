import { t } from "../lib/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clock, DoorOpen, Layers, LocateFixed, MapPin, Maximize2, MessageSquare, Minus, Navigation, Phone, Plus } from "lucide-react";
import { BUILDINGS, OFFICES, distanceM, floorOf, routeLink, telLink, type Building } from "../lib/campus";

// Виртуальная карта кампуса: корпуса и кампусы по координатам 2ГИС, подложка OpenStreetMap,
// «Где я» по геолокации браузера, ближайший корпус и кабинеты внутри по этажам.
// Своя лёгкая «плиточная» карта без внешних библиотек: если плитки не грузятся — остаётся схема.

const TILE = 256;
const MIN_Z = 13;
const MAX_Z = 18;
const KIND_COLOR: Record<Building["kind"], string> = { study: "#0b2d5c", dorm: "#1f78c4", other: "#5b6b80" };

function project(lat: number, lon: number, z: number) {
  const n = TILE * 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
}
function unproject(x: number, y: number, z: number) {
  const n = TILE * 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { lat, lon };
}
function metersPerPixel(lat: number, z: number) {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;
}
function fmtDist(m: number) {
  return m < 1000 ? `${Math.round(m / 10) * 10} ${t("м")}` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} ${t("км")}`;
}

type Geo =
  | { state: "off" }
  | { state: "wait" }
  | { state: "on"; lat: number; lon: number; acc: number }
  | { state: "error"; message: string };

const CORE = ["A", "CH139", "K2", "K3"];
const CAMPUS_CENTER = (() => {
  const lats = BUILDINGS.map((b) => b.lat);
  const lons = BUILDINGS.map((b) => b.lon);
  return { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lon: (Math.min(...lons) + Math.max(...lons)) / 2 };
})();

export default function CampusMap({
  stats,
  onDrill,
  onFloors,
}: {
  /** Число обращений по месту (у администрации). */
  stats?: Map<string, { total: number; negative: number }>;
  onDrill?: (place: string) => void;
  /** Открыть поэтажную схему главного корпуса. */
  onFloors?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 520 });
  const [zoom, setZoom] = useState(16);
  const [center, setCenter] = useState(CAMPUS_CENTER);
  const [selected, setSelected] = useState<string>("A");
  const [tiles, setTiles] = useState(true);
  const [tilesFailed, setTilesFailed] = useState(0);
  const [geo, setGeo] = useState<Geo>({ state: "off" });
  const watch = useRef<number | null>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => () => {
    if (watch.current != null) navigator.geolocation?.clearWatch(watch.current);
  }, []);

  // Подобрать масштаб, чтобы влезли все корпуса (и вы, если рядом).
  // По умолчанию — главный кампус на Ломова/Чокина; «Показать всё» добавляет кампус № 1 и колледж на Толстого.
  const fit = useCallback(
    (extra?: { lat: number; lon: number }, all = false) => {
      const base = all ? BUILDINGS : BUILDINGS.filter((b) => CORE.includes(b.id));
      const pts = [...base.map((b) => ({ lat: b.lat, lon: b.lon })), ...(extra ? [extra] : [])];
      for (let z = MAX_Z; z >= MIN_Z; z--) {
        const ps = pts.map((p) => project(p.lat, p.lon, z));
        const w = Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x));
        const h = Math.max(...ps.map((p) => p.y)) - Math.min(...ps.map((p) => p.y));
        if (w < size.w - 90 && h < size.h - 90) {
          const cx = (Math.max(...ps.map((p) => p.x)) + Math.min(...ps.map((p) => p.x))) / 2;
          const cy = (Math.max(...ps.map((p) => p.y)) + Math.min(...ps.map((p) => p.y))) / 2;
          setZoom(z);
          setCenter(unproject(cx, cy, z));
          return;
        }
      }
      setZoom(MIN_Z);
    },
    [size.w, size.h],
  );
  useEffect(() => {
    fit();
  }, [fit]);

  const c = project(center.lat, center.lon, zoom);
  const ox = c.x - size.w / 2;
  const oy = c.y - size.h / 2;
  const toScreen = (lat: number, lon: number) => {
    const p = project(lat, lon, zoom);
    return { x: p.x - ox, y: p.y - oy };
  };

  const tileList = useMemo(() => {
    if (!tiles) return [];
    const n = 2 ** zoom;
    const out: { key: string; src: string; x: number; y: number }[] = [];
    for (let tx = Math.floor(ox / TILE); tx <= Math.floor((ox + size.w) / TILE); tx++)
      for (let ty = Math.floor(oy / TILE); ty <= Math.floor((oy + size.h) / TILE); ty++) {
        if (ty < 0 || ty >= n) continue;
        const wx = ((tx % n) + n) % n;
        out.push({ key: `${zoom}/${tx}/${ty}`, src: `https://tile.openstreetmap.org/${zoom}/${wx}/${ty}.png`, x: tx * TILE - ox, y: ty * TILE - oy });
      }
    return out;
  }, [tiles, zoom, ox, oy, size.w, size.h]);
  const noTiles = !tiles || tilesFailed > 2;

  const locate = () => {
    if (!("geolocation" in navigator)) {
      setGeo({ state: "error", message: t("Браузер не поддерживает геолокацию.") });
      return;
    }
    if (watch.current != null) {
      navigator.geolocation.clearWatch(watch.current);
      watch.current = null;
      setGeo({ state: "off" });
      return;
    }
    setGeo({ state: "wait" });
    let first = true;
    watch.current = navigator.geolocation.watchPosition(
      (p) => {
        const here = { lat: p.coords.latitude, lon: p.coords.longitude };
        setGeo({ state: "on", ...here, acc: p.coords.accuracy });
        if (first) {
          first = false;
          const near = Math.min(...BUILDINGS.map((b) => distanceM(here, b)));
          if (near < 5000) fit(here, near > 600);
          else setCenter(CAMPUS_CENTER);
        }
      },
      (e) =>
        setGeo({
          state: "error",
          message:
            e.code === e.PERMISSION_DENIED
              ? t("Доступ к геолокации запрещён. Разрешите его в настройках браузера для этого сайта.")
              : t("Не удалось определить местоположение. Попробуйте на улице или включите GPS."),
        }),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );
  };

  const here = geo.state === "on" ? geo : null;
  const nearest = useMemo(() => {
    if (!here) return null;
    return BUILDINGS.map((b) => ({ b, d: distanceM(here, b) })).sort((a, b) => a.d - b.d)[0];
  }, [here]);

  const sel = BUILDINGS.find((b) => b.id === selected) ?? BUILDINGS[0];
  const offices = OFFICES.filter((o) => o.building === sel.id);
  const floors = useMemo(() => {
    const m = new globalThis.Map<string, typeof offices>();
    for (const o of offices) {
      const f = floorOf(o.room);
      const key = f ? `${f} ${t("этаж")}` : t("Кабинет не указан на сайте");
      m.set(key, [...(m.get(key) ?? []), o]);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "ru"));
  }, [offices]);

  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    setCenter(unproject(d.cx - dx, d.cy - dy, zoom));
  };
  const onPointerUp = () => {
    drag.current = null;
  };
  const zoomBy = (dz: number) => setZoom((z) => Math.max(MIN_Z, Math.min(MAX_Z, z + dz)));

  const userPt = here ? toScreen(here.lat, here.lon) : null;
  const accR = here ? here.acc / metersPerPixel(here.lat, zoom) : 0;

  return (
    <div className="cmap-layout">
      <section className="panel cmap-panel">
        <div
          ref={box}
          className={`cmap ${noTiles ? "schematic" : ""}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={(e) => {
            if (e.ctrlKey || Math.abs(e.deltaY) > 40) zoomBy(e.deltaY > 0 ? -1 : 1);
          }}
          role="application"
          aria-label={t("Карта кампуса: перетаскивайте, чтобы сдвинуть")}
        >
          {!noTiles &&
            tileList.map((tl) => (
              <img
                key={tl.key}
                src={tl.src}
                alt=""
                draggable={false}
                className="cmap-tile"
                style={{ left: tl.x, top: tl.y }}
                onError={() => setTilesFailed((n) => n + 1)}
              />
            ))}
          {userPt && (
            <>
              <span className="cmap-acc" style={{ left: userPt.x, top: userPt.y, width: accR * 2, height: accR * 2 }} />
              <span className="cmap-me" style={{ left: userPt.x, top: userPt.y }} title={t("Вы здесь")} />
            </>
          )}
          {BUILDINGS.filter((b) => b.id !== "MED").map((b) => {
            const p = toScreen(b.lat, b.lon);
            const st = stats?.get(b.place);
            return (
              <button
                key={b.id}
                className={`cmap-pin ${selected === b.id ? "on" : ""} ${nearest?.b.id === b.id ? "near" : ""} ${zoom < 17 && selected !== b.id ? "compact" : ""}`}
                style={{ left: p.x, top: p.y, ["--pin" as string]: KIND_COLOR[b.kind] }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setSelected(b.id)}
                aria-label={b.name}
              >
                <i>{b.short}</i>
                <span>
                  {b.name.replace(" (главный)", "")}
                  {st && st.negative > 0 && <b>{st.negative}</b>}
                </span>
              </button>
            );
          })}
          <div className="cmap-controls" onPointerDown={(e) => e.stopPropagation()}>
            <button onClick={() => zoomBy(1)} aria-label={t("Приблизить")}><Plus size={18} /></button>
            <button onClick={() => zoomBy(-1)} aria-label={t("Отдалить")}><Minus size={18} /></button>
            <button onClick={() => fit(here ?? undefined, true)} aria-label={t("Показать весь кампус")} title={t("Показать весь кампус")}><Maximize2 size={16} /></button>
            <button onClick={() => { setTiles((v) => !v); setTilesFailed(0); }} aria-label={t("Подложка карты")} title={t("Подложка карты")} className={tiles ? "" : "off"}><Layers size={16} /></button>
          </div>
          <button className={`cmap-locate ${geo.state === "on" ? "on" : ""}`} onPointerDown={(e) => e.stopPropagation()} onClick={locate}>
            <LocateFixed size={17} />
            {geo.state === "wait" ? t("Ищу вас…") : geo.state === "on" ? t("Геолокация включена") : t("Где я?")}
          </button>
          <div className="cmap-attr">
            {noTiles ? t("Схема по координатам 2ГИС") : <>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a></>}
          </div>
        </div>
        <div className="cmap-status">
          {geo.state === "error" && <p className="error-note">{geo.message}</p>}
          {here && nearest && (
            <p className={`cmap-near ${nearest.d < 120 ? "inside" : ""}`}>
              <Navigation size={15} />
              {nearest.d < 120
                ? `${t("Вы у здания")}: ${nearest.b.name}.`
                : nearest.d > 5000
                  ? `${t("Вы далеко от кампуса")}: ${t("до")} ${nearest.b.name} — ${fmtDist(nearest.d)}.`
                  : `${t("Ближе всего")}: ${nearest.b.name} — ${fmtDist(nearest.d)}.`}{" "}
              <span className="sp-muted">{t("Точность")} ±{Math.round(here.acc)} {t("м")}</span>
            </p>
          )}
          {geo.state === "off" && <p className="sp-muted">{t("Нажмите «Где я?», чтобы увидеть себя на карте. Местоположение остаётся в вашем браузере и никуда не отправляется.")}</p>}
        </div>
        <div className="cmap-legend">
          <span><i style={{ background: KIND_COLOR.study }} /> {t("Учебные корпуса")}</span>
          <span><i style={{ background: KIND_COLOR.dorm }} /> {t("Кампусы (общежития)")}</span>
          <span><i className="me" /> {t("Вы")}</span>
        </div>
      </section>

      <aside className="panel cmap-side">
        <div className="cmap-side-head">
          <span className="campus-badge" style={{ background: KIND_COLOR[sel.kind] }}>{sel.short}</span>
          <div>
            <h2>{sel.name}</h2>
            <small><MapPin size={12} /> {sel.address}</small>
          </div>
        </div>
        <p className="cmap-what">{sel.what}</p>
        <div className="campus-facts">
          {sel.facts.map((f) => <span key={f}>{f}</span>)}
        </div>
        {here && <p className="sp-muted">{t("От вас")}: {fmtDist(distanceM(here, sel))}</p>}
        <div className="cmap-actions">
          <a className="button primary" href={routeLink(sel)} target="_blank" rel="noreferrer">
            <Navigation size={15} /> {t("Маршрут в 2ГИС")}
          </a>
          {onFloors && sel.id === "A" && (
            <button className="button secondary fp-open" onClick={onFloors}>
              <Layers size={15} /> {t("План 5 этажей")}
            </button>
          )}
          {onDrill && stats?.get(sel.place) && (
            <button className="button secondary" onClick={() => onDrill(sel.place)}>
              <MessageSquare size={15} /> {t("Обращения")}: {stats.get(sel.place)!.total}
            </button>
          )}
        </div>
        <h3 className="cmap-h3"><DoorOpen size={16} /> {t("Что внутри")}</h3>
        {floors.length ? (
          floors.map(([floor, list]) => (
            <div key={floor} className="cmap-floor">
              <strong>{floor}</strong>
              {list.map((o) => (
                <div key={o.id} className="cmap-room">
                  <span className={`room-code ${o.room ? "" : "unknown"}`}>{o.room ?? "?"}</span>
                  <div>
                    <b>{o.name}</b>
                    {o.hours && <small><Clock size={11} /> {o.hours}</small>}
                    {o.phones?.[0] && <a href={telLink(o.phones[0])}><Phone size={11} /> {o.phones[0]}</a>}
                  </div>
                </div>
              ))}
            </div>
          ))
        ) : (
          <p className="sp-muted">{t("Кабинеты этого здания на сайте университета не перечислены.")}</p>
        )}
        <p className="source-note">
          {t("Этаж определён по номеру кабинета (первая цифра), поэтажного плана на сайте нет. Координаты — из 2ГИС.")}{" "}
          <a href={sel.coordSource} target="_blank" rel="noreferrer">{t("источник")}</a>
        </p>
        <div className="cmap-list">
          {BUILDINGS.filter((b) => b.id !== sel.id && b.id !== "MED").map((b) => (
            <button key={b.id} onClick={() => { setSelected(b.id); setCenter({ lat: b.lat, lon: b.lon }); }}>
              <i style={{ background: KIND_COLOR[b.kind] }}>{b.short}</i>
              <span>{b.name}</span>
              {here && <small>{fmtDist(distanceM(here, b))}</small>}
            </button>
          ))}
        </div>
      </aside>
    </div>
  );
}

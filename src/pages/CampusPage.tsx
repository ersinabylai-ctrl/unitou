import { t } from "../lib/i18n";
import { useMemo, useState } from "react";
import { ArrowUpRight, Clock, DoorOpen, ExternalLink, Mail, MapPin, MessageSquare, Phone, Search } from "lucide-react";
import type { Backend } from "../lib/api";
import type { Places, UiFilters } from "../lib/types";
import { BUILDINGS, OFFICES, UNIVERSITY, buildingById, mapLink, telLink, type BuildingKind } from "../lib/campus";
import { useAsync } from "../components/ui";

// «Кампус и кабинеты»: корпуса, кампусы (общежития) и кабинеты служб — с жалобами по каждому месту.
export default function CampusPage({
  backend,
  filters,
  version,
  drill,
}: {
  backend: Backend;
  filters: UiFilters;
  version: number;
  drill: (patch: Partial<UiFilters>) => void;
}) {
  const places = useAsync<Places>(() => backend.places({ ...filters, location: "" }), [backend, filters, version]);
  const [kind, setKind] = useState<"all" | BuildingKind>("all");
  const [building, setBuilding] = useState<string>("all");
  const [q, setQ] = useState("");

  const stats = useMemo(() => {
    const m = new Map<string, { total: number; negative: number; open: number }>();
    for (const p of places.data?.places ?? []) m.set(p.name, { total: p.total, negative: p.negative, open: p.open });
    return m;
  }, [places.data]);

  const buildings = BUILDINGS.filter((b) => kind === "all" || b.kind === kind);
  const needle = q.trim().toLowerCase();
  const offices = OFFICES.filter(
    (o) =>
      (building === "all" || o.building === building) &&
      (!needle ||
        `${o.name} ${o.room ?? ""} ${o.what} ${o.department} ${buildingById(o.building)?.name ?? ""}`.toLowerCase().includes(needle)),
  ).sort((x, y) => Number(!x.room) - Number(!y.room));

  return (
    <div className="campus-layout">
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>{t("Корпуса и кампусы")}</h2>
            <p>{t("Адреса, что где находится и сколько жалоб по каждому месту за выбранный период.")}</p>
          </div>
          <div className="chip-row" role="group" aria-label={t("Тип здания")}>
            {(
              [
                ["all", "Все"],
                ["study", "Учебные корпуса"],
                ["dorm", "Кампусы (общежития)"],
                ["other", "Другое"],
              ] as const
            ).map(([id, label]) => (
              <button key={id} className={kind === id ? "on" : ""} onClick={() => setKind(id)}>
                {t(label)}
              </button>
            ))}
          </div>
        </div>
        <div className="campus-grid">
          {buildings.map((b) => {
            const s = stats.get(b.place);
            return (
              <article
                key={b.id}
                className={`campus-card ${building === b.id ? "active" : ""}`}
                onClick={() => setBuilding(building === b.id ? "all" : b.id)}
                role="button"
                tabIndex={0}
                aria-pressed={building === b.id}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setBuilding(building === b.id ? "all" : b.id);
                  }
                }}
              >
                <div className="campus-card-top">
                  <span className={`campus-badge ${b.kind === "dorm" ? "dorm" : b.kind === "other" ? "other" : ""}`}>{b.short}</span>
                  <div>
                    <strong>{b.name}</strong>
                    <small>
                      <MapPin size={12} /> {b.address}
                    </small>
                  </div>
                </div>
                <small>{b.what}</small>
                <div className="campus-facts">
                  {b.facts.map((f) => (
                    <span key={f}>{f}</span>
                  ))}
                </div>
                <div className="campus-issues">
                  <span>
                    {s ? (
                      <>
                        {t("Обращений")}: {s.total} · {t("жалоб")} <b className={s.negative ? "" : "ok"}>{s.negative}</b>
                      </>
                    ) : places.data ? (
                      t("Обращений пока нет")
                    ) : (
                      "…"
                    )}
                  </span>
                  <span className="room-meta">
                    {s && (
                      <button
                        className="text-button"
                        onClick={(e) => {
                          e.stopPropagation();
                          drill({ location: b.place });
                        }}
                      >
                        <MessageSquare size={13} /> {t("Открыть")}
                      </button>
                    )}
                    <a href={mapLink(b.address)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                      <MapPin size={13} /> 2ГИС
                    </a>
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>
              <DoorOpen size={20} style={{ verticalAlign: "-3px", marginRight: 8 }} />
              {t("Кабинеты и службы")}
            </h2>
            <p>
              {building === "all"
                ? t("Куда идти студенту: кабинет, часы приёма и телефон. Нажмите на корпус выше, чтобы показать только его.")
                : `${t("Показаны кабинеты")}: ${buildingById(building)?.name ?? ""}`}
            </p>
          </div>
          {building !== "all" && (
            <button className="button secondary" onClick={() => setBuilding("all")}>
              {t("Все корпуса")}
            </button>
          )}
        </div>
        <div className="room-tools">
          <label style={{ position: "relative", flex: "1 1 260px", display: "flex" }}>
            <Search size={16} style={{ position: "absolute", left: 12, top: 13, color: "var(--tou-muted)" }} />
            <input
              style={{ paddingLeft: 36, width: "100%" }}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("Найти: психолог, справка, А-117, Wi-Fi…")}
              aria-label={t("Поиск кабинета или службы")}
            />
          </label>
        </div>
        <div className="room-list">
          {offices.map((o) => {
            const b = buildingById(o.building);
            return (
              <div className="room-row" key={o.id}>
                <div className={`room-code ${o.room ? "" : "unknown"}`}>
                  {o.room ?? t("каб. ?")}
                  <small>{o.floor ?? (b ? `${t("корпус")} ${b.short}` : "")}</small>
                </div>
                <div className="room-main">
                  <strong>{o.name}</strong>
                  <p>{o.what}</p>
                  <div className="room-meta">
                    {b && (
                      <span>
                        <MapPin size={13} /> {b.name}, {b.address.replace("Павлодар, ", "")}
                      </span>
                    )}
                    {o.hours && (
                      <span>
                        <Clock size={13} /> {o.hours}
                      </span>
                    )}
                    {(o.phones ?? []).map((p) => (
                      <a key={p} href={telLink(p)}>
                        <Phone size={13} /> {p}
                      </a>
                    ))}
                    {o.email && (
                      <a href={`mailto:${o.email}`}>
                        <Mail size={13} /> {o.email}
                      </a>
                    )}
                    {o.link && (
                      <a href={o.link} target="_blank" rel="noreferrer">
                        <ExternalLink size={13} /> {t("Открыть сайт")}
                      </a>
                    )}
                  </div>
                  {!o.room && <p className="source-note">{t("Номер кабинета на сайте не указан — уточните в колл-центре.")}</p>}
                </div>
                <div className="room-actions">
                  <button className="button secondary" onClick={() => drill({ department: o.department })}>
                    {t("Обращения")} <ArrowUpRight size={14} />
                  </button>
                  <a className="source-note" href={o.source} target="_blank" rel="noreferrer">
                    {t("источник")}
                  </a>
                </div>
              </div>
            );
          })}
          {!offices.length && <p className="source-note">{t("Ничего не найдено. Попробуйте другое слово.")}</p>}
        </div>
      </section>

      <section className="panel campus-detail">
        <h2>{t("Контакты университета")}</h2>
        <dl>
          <dt>{t("Адрес")}</dt>
          <dd>{UNIVERSITY.address}</dd>
          <dt>{t("Канцелярия")}</dt>
          <dd>
            <a href={telLink(UNIVERSITY.phone)}>{UNIVERSITY.phone}</a> · <a href={`mailto:${UNIVERSITY.email}`}>{UNIVERSITY.email}</a>
          </dd>
          <dt>{t("Факультетов")}</dt>
          <dd>{UNIVERSITY.faculties}</dd>
          <dt>{t("Студентов")}</dt>
          <dd>{UNIVERSITY.students}</dd>
          <dt>{t("Сайт")}</dt>
          <dd>
            <a href={UNIVERSITY.site} target="_blank" rel="noreferrer">
              tou.edu.kz
            </a>
          </dd>
        </dl>
        <p className="source-note">
          {t("Данные взяты с официального сайта tou.edu.kz и карточек 2ГИС 4 ноября 2026 года. Если кабинет переехал — поправьте файл src/lib/campus.ts.")}
        </p>
      </section>
    </div>
  );
}

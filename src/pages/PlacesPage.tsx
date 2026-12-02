import { t } from "../lib/i18n";
import { useState } from "react";
import { MapPin } from "lucide-react";
import type { Backend } from "../lib/api";
import type { Place, Places, UiFilters } from "../lib/types";
import { Empty, ErrorNote, Loading, useAsync } from "../components/ui";

// Дашборд «Корпуса»: тепловая карта мест × тем, сравнение корпусов и общежитий по жалобам.
export default function PlacesPage({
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
  const res = useAsync<Places>(() => backend.places(filters), [backend, filters, version]);
  const [kind, setKind] = useState<"all" | "district" | "address">("all");
  if (res.error) return <ErrorNote text={res.error} />;
  if (!res.data) return <Loading />;
  const { columns, places, districts } = res.data;
  const rows = places.filter((p) => kind === "all" || p.kind === kind);
  const maxCell = Math.max(1, ...rows.flatMap((p) => Object.values(p.cells)));
  const compare = [...(districts.length >= 2 ? districts : places)].sort((a, b) => b.negative - a.negative || b.negative_share - a.negative_share).slice(0, 8);
  const maxNeg = Math.max(1, ...compare.map((p) => p.negative));
  return (
    <>
      <div className="detail-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>{t("Где больше всего жалоб")}</h2>
              <p>{districts.length >= 2 ? t("Корпуса и общежития: число жалоб и их доля среди всех сообщений об этом месте") : t("Места: число жалоб и их доля среди всех сообщений")}</p>
            </div>
          </div>
          <div className="district-compare">
            {compare.map((p) => (
              <button key={p.name} onClick={() => drill({ location: p.name, days: filters.days })}>
                <span className="dc-name">
                  <MapPin size={13} /> {p.name}
                </span>
                <span className="dc-bar">
                  <span style={{ width: `${Math.round((100 * p.negative) / maxNeg)}%` }} />
                </span>
                <strong>{p.negative}</strong>
                <small>
                  {p.negative_share}% {t("из")} {p.total}
                </small>
              </button>
            ))}
            {!compare.length && <Empty text="В обращениях пока не найдено корпусов, общежитий и аудиторий." />}
          </div>
        </section>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>{t("Самые проблемные места")}</h2>
              <p>{t("Где больше всего нерешённых и срочных обращений")}</p>
            </div>
          </div>
          <div className="place-list">
            {[...places]
              .sort((a, b) => b.high - a.high || b.open - a.open)
              .slice(0, 8)
              .map((p) => (
                <button key={p.name} onClick={() => drill({ location: p.name, status: "open", days: 0 })}>
                  <MapPin size={13} />
                  <span>{p.name}</span>
                  <strong>{p.open}</strong>
                  <small>
                    {t("в работе, из них срочных")} {p.high} · {t("чаще всего")} {t(p.top_department)}
                  </small>
                </button>
              ))}
          </div>
        </section>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>{t("Тепловая карта: места и темы")}</h2>
            <p>{t("Чем темнее клетка, тем больше обращений. Нажмите на клетку, чтобы открыть эти обращения.")}</p>
          </div>
          <div className="segmented" role="group" aria-label={t("Что показывать")}>
            {(
              [
                ["all", "Все"],
                ["district", "Корпуса"],
                ["address", "Аудитории и объекты"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} className={kind === k ? "active" : ""} onClick={() => setKind(k)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {rows.length ? (
          <div className="table-scroll">
            <table className="heatmap">
              <thead>
                <tr>
                  <th>{t("Место")}</th>
                  {columns.map((c) => (
                    <th key={c}>{t(c)}</th>
                  ))}
                  <th>{t("Жалоб")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p: Place) => (
                  <tr key={p.name}>
                    <th scope="row">{p.name}</th>
                    {columns.map((c) => {
                      const n = p.cells[c] ?? 0;
                      return (
                        <td key={c}>
                          <button
                            className="heat"
                            style={{ background: n ? `rgba(7, 131, 110, ${0.12 + (0.78 * n) / maxCell})` : undefined, color: n / maxCell > 0.5 ? "#fff" : undefined }}
                            disabled={!n}
                            title={`${p.name} · ${t(c)}: ${n}`}
                            onClick={() => drill({ location: p.name, department: c })}
                          >
                            {n || ""}
                          </button>
                        </td>
                      );
                    })}
                    <td className={p.negative_share >= 60 ? "neg-high" : ""}>{p.negative_share}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty text="Нет мест по выбранным фильтрам." />
        )}
        {res.data.without_place > 0 && (
          <p className="data-note heat-note">{t("Ещё")} {res.data.without_place} {t("обращений без адреса — они есть в общей ленте.")}</p>
        )}
      </section>
    </>
  );
}

import { t } from "../lib/i18n";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import type { Backend } from "../lib/api";
import type { Overview, UiFilters } from "../lib/types";
import ItemTable from "../components/ItemTable";
import { ProblemList } from "./OverviewPage";
import { ErrorNote, fmtHours, Loading, useAsync } from "../components/ui";

export default function DepartmentsPage({
  backend,
  filters,
  version,
  selected,
  select,
  drill,
  openItem,
}: {
  backend: Backend;
  filters: UiFilters;
  version: number;
  selected: string | null;
  select: (name: string | null) => void;
  drill: (patch: Partial<UiFilters>) => void;
  openItem: (id: string) => void;
}) {
  const scoped = selected ? { ...filters, department: selected } : filters;
  const ov = useAsync<Overview>(() => backend.overview(scoped), [backend, scoped.department, filters, version]);
  const items = useAsync(
    () => (selected ? backend.items(scoped, 0, 8, "priority") : Promise.resolve(null)),
    [backend, selected, filters, version],
  );
  if (ov.error) return <ErrorNote text={ov.error} />;
  if (!ov.data) return <Loading />;
  const rows = ov.data.departments.filter((d) => !selected || d.name === selected);
  const ranked = [...ov.data.departments].filter((d) => d.rating !== null).sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));

  if (selected) {
    const d = rows[0];
    return (
      <>
        <button className="text-button back" onClick={() => select(null)}>
          <ArrowLeft size={14} /> {t("Все службы")}
        </button>
        <section className="metrics metrics-6">
          {[
            ["Обращений", d?.total ?? 0],
            ["Негативных", `${d?.negative ?? 0}`],
            ["Высокий приоритет", d?.high ?? 0],
            ["Доля решённых", `${d?.resolved_share ?? 0}%`],
            ["Передача", fmtHours(d?.avg_transfer_hours)],
            ["Решение", fmtHours(d?.avg_resolve_hours)],
          ].map(([label, value]) => (
            <div className="metric static" key={String(label)}>
              <div className="metric-top">
                <span>{label}</span>
              </div>
              <strong>{value}</strong>
            </div>
          ))}
        </section>
        <div className="detail-grid">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>{t("Проблемы подразделения")}</h2>
                <p>{t("По приоритету")}</p>
              </div>
            </div>
            <ProblemList rows={ov.data.top_clusters} onOpen={(c) => drill({ cluster_id: c.id, department: selected })} />
          </section>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>{t("Срочные обращения")}</h2>
                <p>{t("Сначала высокий приоритет")}</p>
              </div>
              <button className="text-button" onClick={() => drill({ department: selected })}>
                {t("Все")} <ArrowUpRight size={14} />
              </button>
            </div>
            {items.data ? <ItemTable rows={items.data.items} compact onOpen={openItem} /> : <Loading />}
          </section>
        </div>
      </>
    );
  }

  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>{t("Нагрузка и результаты")}</h2>
        <span className="subtle-chip">{t("Рейтинг: 60% доля решённых + 40% скорость решения")}</span>
      </div>
      <div className="table-scroll">
        <table className="departments-table">
          <thead>
            <tr>
              <th>{t("Подразделение")}</th>
              <th>{t("Обращения")}</th>
              <th>{t("Тональность")}</th>
              <th>{t("Высокий приоритет")}</th>
              <th>{t("Передача / решение")}</th>
              <th>{t("Доля решений")}</th>
              <th>{t("Рейтинг")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.name}>
                <td>
                  <button className="link-button" onClick={() => select(d.name)}>
                    <strong>{t(d.name)}</strong>
                  </button>
                </td>
                <td>{d.total}</td>
                <td>
                  <div className="mini-sentiment" title={`негатив ${d.negative}, нейтрально ${d.neutral}, позитив ${d.positive}`}>
                    <i className="negative" style={{ flex: d.negative || 0.001 }} />
                    <i className="neutral" style={{ flex: d.neutral || 0.001 }} />
                    <i className="positive" style={{ flex: d.positive || 0.001 }} />
                  </div>
                  <small className="muted-small">{d.total ? `${d.mood > 0 ? "+" : ""}${d.mood}` : "—"}</small>
                </td>
                <td>{d.high}</td>
                <td>
                  {fmtHours(d.avg_transfer_hours)} / {fmtHours(d.avg_resolve_hours)}
                </td>
                <td>
                  <div className="inline-progress">
                    <progress max={100} value={d.resolved_share} />
                    {Math.round(d.resolved_share)}%
                  </div>
                </td>
                <td>{d.rating === null ? "—" : <span className="rating">{ranked.findIndex((r) => r.name === d.name) + 1}. {d.rating}</span>}</td>
                <td>
                  <button className="icon-button" aria-label={`Обращения: ${d.name}`} onClick={() => drill({ department: d.name })}>
                    <ArrowUpRight size={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

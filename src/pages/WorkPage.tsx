import { t } from "../lib/i18n";
import { AlarmClock, ChevronRight, Hourglass, Inbox, ShieldQuestion, Timer } from "lucide-react";
import type { Backend } from "../lib/api";
import type { ApiItem, Operations, UiFilters } from "../lib/types";
import { Deadline, Empty, ErrorNote, Loading, Metric, Pill, priorityLabels, useAsync } from "../components/ui";

// Дашборд 7 «Работа с обращениями»: очередь, просрочки, нагрузка, соблюдение сроков (ТЗ 3.8.2).
export default function WorkPage({
  backend,
  filters,
  version,
  drill,
  openItem,
}: {
  backend: Backend;
  filters: UiFilters;
  version: number;
  drill: (patch: Partial<UiFilters>) => void;
  openItem: (id: string) => void;
}) {
  const res = useAsync<Operations>(() => backend.operations(filters), [backend, filters, version]);
  if (res.error) return <ErrorNote text={res.error} />;
  if (!res.data) return <Loading />;
  const { counts, sla_hours: sla, departments, overdue, due_soon: soon } = res.data;
  const maxOpen = Math.max(1, ...departments.map((d) => d.open));
  return (
    <>
      <section className="sla-rules panel">
        <Timer size={18} />
        <p>
          {t("Срок решения считается с момента публикации: срочные —")} <strong>{sla.high} {t("ч")}</strong>, {t("средние —")}{" "}
          <strong>{Math.round(sla.medium / 24)} {t("дня")}</strong>{t(", обычные —")} <strong>{Math.round(sla.low / 24)} {t("дней")}</strong>.
        </p>
      </section>
      <section className="metrics metrics-6" aria-label={t("Очередь")}>
        <Metric
          label={t("Просрочено")}
          value={counts.overdue}
          icon={AlarmClock}
          tone="orange"
          hint={t("Срок решения прошёл, а обращение не закрыто.")}
          footer={t("Нужно ускорить в первую очередь")}
          onClick={() => drill({ overdue: true, days: 0 })}
        />
        <Metric
          label={t("Срок истекает")}
          value={counts.due_soon}
          icon={Hourglass}
          hint={t("До конца срока осталось меньше 6 часов.")}
          footer={t("Меньше 6 часов до срока")}
          onClick={() => drill({ status: "open", days: 0 })}
        />
        <Metric
          label={t("Никто не взял")}
          value={counts.new}
          icon={Inbox}
          hint={t("Обращения в статусе «Новое»: ещё не переданы в отдел.")}
          footer={t("Статус «Новое»")}
          onClick={() => drill({ status: "Новое", days: 0 })}
        />
        <Metric
          label={t("Проверить вручную")}
          value={counts.review}
          icon={ShieldQuestion}
          tone="orange"
          hint={t("Система не уверена в теме или отделе.")}
          footer={t("Тема определена неуверенно")}
          onClick={() => drill({ review: true, status: "open", days: 0 })}
        />
        <Metric
          label={t("Решено вовремя")}
          value={res.data.sla_met_share === null ? "—" : `${res.data.sla_met_share}%`}
          icon={Timer}
          tone="purple"
          hint={t("Из решённых за период — сколько уложились в срок.")}
          footer={`${t("Решено за период:")} ${res.data.resolved_in_period}`}
          onClick={() => drill({ status: "done" })}
        />
        <Metric
          label={t("Всего в работе")}
          value={counts.open}
          icon={Inbox}
          hint={t("Все нерешённые обращения.")}
          footer={t("Нерешённые обращения")}
          onClick={() => drill({ status: "open", days: 0 })}
        />
      </section>
      <div className="detail-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>{t("Просроченные")}</h2>
              <p>{t("Сначала самые давние")}</p>
            </div>
            {counts.overdue > overdue.length && (
              <button className="text-button" onClick={() => drill({ overdue: true, days: 0 })}>
                {t("Все")} {counts.overdue} <ChevronRight size={15} />
              </button>
            )}
          </div>
          <QueueList rows={overdue} openItem={openItem} empty="Просроченных нет." />
        </section>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>{t("Срок истекает")}</h2>
              <p>{t("Успеть в ближайшие часы")}</p>
            </div>
          </div>
          <QueueList rows={soon} openItem={openItem} empty="В ближайшие 6 часов сроки не истекают." />
        </section>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>{t("Нагрузка подразделений")}</h2>
            <p>{t("Сколько нерешённых обращений у каждого отдела и сколько из них просрочено")}</p>
          </div>
        </div>
        <div className="load-table">
          {departments.map((d) => (
            <button key={d.name} className="load-row" onClick={() => drill({ department: d.name, status: "open", days: 0 })}>
              <span className="load-name">{t(d.name)}</span>
              <span className="load-bar" aria-hidden>
                <span className="load-open" style={{ width: `${(100 * d.open) / maxOpen}%` }} />
                <span className="load-late" style={{ width: `${(100 * d.overdue) / maxOpen}%` }} />
              </span>
              <span className="load-num">
                <strong>{d.open}</strong> {t("в работе")}
              </span>
              <span className={`load-num ${d.overdue ? "late" : ""}`}>
                <strong>{d.overdue}</strong> {t("просрочено")}
              </span>
              <span className="load-num">
                <strong>{d.new}</strong> {t("новых")}
              </span>
            </button>
          ))}
          {!departments.length && <Empty text="Нерешённых обращений нет." />}
        </div>
      </section>
    </>
  );
}

function QueueList({ rows, openItem, empty }: { rows: ApiItem[]; openItem: (id: string) => void; empty: string }) {
  if (!rows.length) return <Empty text={empty} />;
  return (
    <div className="problem-list">
      {rows.map((i) => (
        <button className="problem-row" key={i.id} onClick={() => openItem(i.id)}>
          <span className="problem-name">
            <strong>{i.problem ? i.problem[0].toUpperCase() + i.problem.slice(1) : i.text.slice(0, 80)}</strong>
            <small>
              {t(i.department)}
              {i.location && <> · {i.location}</>} · <Deadline item={i} />
            </small>
          </span>
          <Pill kind={i.priority}>{priorityLabels[i.priority]}</Pill>
          <ChevronRight size={16} />
        </button>
      ))}
    </div>
  );
}

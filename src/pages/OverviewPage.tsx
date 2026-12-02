import { t } from "../lib/i18n";
import { lazy, Suspense, useState, type ReactNode } from "react";

const PIN_KEY = "unitou-pinned";
import {
  Activity,
  AlarmClock,
  ArrowRight,
  ArrowUpRight,
  CheckCheck,
  ChevronRight,
  Flame,
  MapPin,
  MessageSquare,
  Pin,
  PinOff,
  ShieldQuestion,
  Siren,
  TrendingUp,
  TriangleAlert,
} from "lucide-react";
import type { Backend } from "../lib/api";
import type { Alerts, ApiItem, Cluster, Overview, UiFilters } from "../lib/types";
import ItemTable from "../components/ItemTable";
import {
  deptColor,
  Empty,
  ErrorNote,
  fmtHours,
  Loading,
  Metric,
  Pill,
  plural,
  priorityLabels,
  sentimentLabels,
  useAsync,
} from "../components/ui";

const TrendChart = lazy(() => import("../components/TrendChart"));

export default function OverviewPage({
  backend,
  filters,
  version,
  drill,
  openItem,
  openPage,
  showHelp,
}: {
  backend: Backend;
  filters: UiFilters;
  version: number;
  drill: (patch: Partial<UiFilters>) => void;
  openItem: (id: string) => void;
  openPage: (page: "problems" | "departments") => void;
  showHelp: () => void;
}) {
  const ov = useAsync<Overview>(() => backend.overview(filters), [backend, filters, version]);
  const recent = useAsync<{ items: ApiItem[] }>(() => backend.items(filters, 0, 4), [backend, filters, version]);
  const alerts = useAsync<Alerts>(() => backend.alerts(), [backend, version]);
  const [pinned, setPinned] = useState<string[]>(() => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(PIN_KEY) || "[]");
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const togglePin = (id: string) =>
    setPinned((p) => {
      const next = p.includes(id) ? p.filter((x) => x !== id) : [...p, id];
      try {
        localStorage.setItem(PIN_KEY, JSON.stringify(next));
      } catch {
        /* хранилище недоступно */
      }
      return next;
    });
  if (ov.error) return <ErrorNote text={ov.error} />;
  if (!ov.data) return <Loading />;
  const { stats, departments, top_clusters: top, hot, by_source, by_location, by_day } = ov.data;
  const topDeps = departments.filter((d) => d.total).sort((a, b) => b.total - a.total).slice(0, 6);
  const maxDep = Math.max(1, ...topDeps.map((d) => d.total));
  const maxSource = Math.max(1, ...by_source.map((s) => s.total));
  const blocks: { id: string; title: string; node: ReactNode }[] = [
    { id: "todo", title: "Что сделать сейчас", node: (
      <>{ov.data.todo && <TodoBlock todo={ov.data.todo} drill={drill} />}</>
    ) },
    { id: "alerts", title: "Оповещения", node: (
      <>{alerts.data && (alerts.data.spikes.length > 0 || alerts.data.critical.length > 0) && (
        <AlertsBlock alerts={alerts.data} drill={drill} openItem={openItem} />
      )}</>
    ) },
    { id: "metrics", title: "Ключевые показатели", node: (
      <section className="metrics metrics-6" aria-label={t("Ключевые показатели")}>
        <Metric
          label={t("Всего обращений")}
          value={stats.total}
          icon={MessageSquare}
          hint={t("Сколько сообщений и жалоб студентов собрано за выбранный период. Нажмите, чтобы открыть список.")}
          spark={by_day.map((d) => d.total)}
          footer={stats.prev_total !== undefined ? `${t("Прошлый период:")} ${stats.prev_total}` : t("За выбранный период")}
          delta={{ value: stats.growth, goodWhenUp: false }}
          onClick={() => drill({})}
        />
        <Metric
          label={t("Срочные")}
          hint={t("Жалобы, которые нужно разобрать в первую очередь: много повторов, угроза людям или быстрый рост.")}
          spark={by_day.map((d) => d.negative)}
          value={stats.high}
          icon={TriangleAlert}
          tone="orange"
          footer={`${stats.high_share}% ${t("от всех")}`}
          onClick={() => drill({ priority: "high" })}
        />
        <Metric
          label={t("Решено")}
          hint={t("Обращения со статусом «Решено» или «Закрыто».")}
          spark={by_day.map((d) => d.positive)}
          value={stats.resolved}
          icon={CheckCheck}
          footer={`${stats.resolved_share}% · ${t("решение в среднем")} ${fmtHours(stats.avg_resolve_hours)}`}
          onClick={() => drill({ status: "done" })}
        />
        <Metric
          label={t("Настроение студентов")}
          hint={t("Доля добрых отзывов минус доля жалоб. Ниже нуля — жалоб больше, чем благодарностей.")}
          value={`${stats.mood > 0 ? "+" : ""}${stats.mood}`}
          icon={Activity}
          tone="purple"
          footer={stats.mood < 0 ? t("Жалоб больше, чем благодарностей") : t("Благодарностей не меньше, чем жалоб")}
          delta={
            stats.prev_mood !== null && stats.prev_mood !== undefined
              ? { value: stats.mood - stats.prev_mood, goodWhenUp: true, suffix: t(" п.п.") }
              : undefined
          }
          onClick={showHelp}
        />
        <Metric
          label={t("Скорость передачи")}
          hint={t("Сколько в среднем проходит от публикации жалобы до передачи в отдел.")}
          value={fmtHours(stats.avg_transfer_hours)}
          icon={ArrowRight}
          footer={t("От публикации до передачи в отдел")}
          onClick={() => drill({ status: "Передано" })}
        />
        <Metric
          label={t("Проверить вручную")}
          hint={t("Система не уверена в теме или отделе — сотрудник должен посмотреть и поправить.")}
          value={stats.review}
          icon={ShieldQuestion}
          tone="orange"
          footer={`${stats.review_share}% — ${t("тема определена неуверенно")}`}
          onClick={() => drill({ review: true })}
        />
      </section>
    ) },
    { id: "insight", title: "Главное сегодня", node: (
      <section className="insight">
        <span className="insight-icon">
          <TriangleAlert size={22} />
        </span>
        <div>
          <div className="insight-title">
            {t("Главное сегодня")}
          </div>
          <p>
            {top.length ? (
              <>
                {t("Больше всего жалуются:")} <strong>{top[0].title.toLowerCase()}</strong>
                {top[0].location ? ` (${top[0].location})` : ""}: {top[0].count}{" "}
                {plural(top[0].count, "обращение", "обращения", "обращений")}.{" "}
                {hot[0] && hot[0].id !== top[0].id && (
                  <>
                    {t("За сутки быстрее всего растёт тема")} <strong>«{hot[0].title.toLowerCase()}»</strong>.{" "}
                  </>
                )}
                {t("Срочных обращений:")} <strong>{stats.high}</strong>.
              </>
            ) : (
              "Измените фильтры, чтобы увидеть сводку по обращениям."
            )}
          </p>
        </div>
        <button onClick={() => openPage("problems")} className="insight-action">
          {t("Посмотреть проблемы")}
          <ArrowRight size={16} />
        </button>
      </section>
    ) },
    { id: "charts", title: "Динамика обращений", node: (
      <div className="analytics-grid">
        <section className="panel trend-panel">
          <div className="panel-heading">
            <div>
              <h2>{t("Динамика обращений")}</h2>
              <p>{t("Сколько сообщений приходит каждый день")}</p>
            </div>
            <span className="subtle-chip">{t("По дням")}</span>
          </div>
          <div className="chart-legend">
            <span>
              <i className="legend-dot teal" />
              {t("Все обращения")}
            </span>
            <span>
              <i className="legend-dot peach" />
              {t("Негативные")}
            </span>
          </div>
          <Suspense fallback={<div className="trend-chart" aria-label={t("Загрузка графика")} />}>
            <TrendChart days={by_day} />
          </Suspense>
        </section>
        <section className="panel sentiment-panel">
          <div className="panel-heading">
            <div>
              <h2>{t("Настроение в университете")}</h2>
              <p>{t("Жалобы, нейтральные сообщения и благодарности")}</p>
            </div>
            <Activity size={18} className="muted" />
          </div>
          <div className="sentiment-total">
            <strong>{stats.total}</strong>
            <span>{t("обращений проанализировано")}</span>
          </div>
          <div className="sentiment-stack" aria-label={t("Распределение тональности")}>
            {(["negative", "neutral", "positive"] as const).map((k) => (
              <button
                key={k}
                title={`${sentimentLabels[k]}: ${stats[k]}`}
                aria-label={`${sentimentLabels[k]}: ${stats[k]}`}
                style={{ flex: stats[k] || 0.001 }}
                className={k}
                onClick={() => drill({ sentiment: k })}
              />
            ))}
          </div>
          <div className="sentiment-list">
            {(["negative", "neutral", "positive"] as const).map((k) => (
              <button key={k} onClick={() => drill({ sentiment: k })}>
                <span>
                  <i className={`legend-dot ${k}`} />
                  {sentimentLabels[k]}
                </span>
                <strong>
                  {stats[k]}
                  <small>{stats.total ? Math.round((stats[k] / stats.total) * 100) : 0}%</small>
                </strong>
              </button>
            ))}
          </div>
          {!ov.data.llm && <div className="data-note">{t("Сейчас тема и тон определяются по ключевым словам")}</div>}
        </section>
      </div>
    ) },
    { id: "problems", title: "Топ-5 проблем", node: (
      <div className="detail-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>
                {t("Топ-5 проблем")} <span className="count-label">{top.length}</span>
              </h2>
              <p>{t("Повторяются чаще всего — с них стоит начать")}</p>
            </div>
            <button className="text-button" onClick={() => openPage("problems")}>
              {t("Все проблемы")}
              <ArrowUpRight size={15} />
            </button>
          </div>
          <ProblemList rows={top} onOpen={(c) => drill({ cluster_id: c.id })} />
        </section>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>
                <Flame size={16} className="hot-icon" /> {t("Быстро растут за сутки")}
              </h2>
              <p>{t("Новые жалобы за последние 24 часа")}</p>
            </div>
          </div>
          <ProblemList rows={hot} hot onOpen={(c) => drill({ cluster_id: c.id, days: 1 })} />
        </section>
      </div>
    ) },
    { id: "breakdown", title: "По подразделениям", node: (
      <div className="detail-grid three">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>{t("По подразделениям")}</h2>
              <p>{t("Сколько обращений у каждого отдела")}</p>
            </div>
            <button className="icon-button" aria-label={t("Все службы")} onClick={() => openPage("departments")}>
              <ArrowUpRight size={19} />
            </button>
          </div>
          <div className="department-bars">
            {topDeps.map((d, i) => (
              <button key={d.name} onClick={() => drill({ department: d.name })}>
                <span>
                  <span>
                    <i className="dept-dot" style={{ background: deptColor(d.name) }} />
                    {t(d.name)}
                  </span>
                  <strong>{d.total}</strong>
                </span>
                <span className="dept-bar" data-i={i}>
                  <span style={{ width: `${(100 * d.total) / maxDep}%`, background: deptColor(d.name) }} />
                </span>
              </button>
            ))}
            {!topDeps.length && <Empty />}
          </div>
        </section>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>{t("Источники")}</h2>
              <p>{t("Откуда приходят обращения")}</p>
            </div>
          </div>
          <div className="department-bars">
            {by_source.map((s, i) => (
              <button key={s.name} onClick={() => drill({ source: s.name })}>
                <span>
                  <span>{s.name}</span>
                  <strong>{s.total}</strong>
                </span>
                <progress className={`bar-${Math.min(i, 4)}`} value={s.total} max={maxSource} />
              </button>
            ))}
            {!by_source.length && <Empty />}
          </div>
        </section>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>{t("Места")}</h2>
              <p>{t("Где жалуются чаще")}</p>
            </div>
          </div>
          <div className="place-list">
            {by_location.map((p) => (
              <button key={p.name} onClick={() => drill({ q: p.name })}>
                <MapPin size={13} />
                <span>{p.name}</span>
                <strong>{p.total}</strong>
                <small>{p.negative} {plural(p.negative, "жалоба", "жалобы", "жалоб")}</small>
              </button>
            ))}
            {!by_location.length && <Empty text="Адреса в обращениях не найдены." />}
          </div>
        </section>
      </div>
    ) },
    { id: "recent", title: "Последние обращения", node: (
      <section className="panel recent-panel">
        <div className="panel-heading">
          <div>
            <h2>{t("Последние обращения")}</h2>
            <p>{t("Новые сообщения из всех источников")}</p>
          </div>
          <button className="text-button" onClick={() => drill({})}>
            {t("Вся лента")}
            <ArrowRight size={15} />
          </button>
        </div>
        {recent.data ? <ItemTable rows={recent.data.items} compact onOpen={openItem} /> : <Loading />}
      </section>
    ) },
  ];
  const ordered = [...blocks.filter((b) => pinned.includes(b.id)).sort((a, b) => pinned.indexOf(a.id) - pinned.indexOf(b.id)), ...blocks.filter((b) => !pinned.includes(b.id))];
  return (
    <>
      {ordered.map((b) => (
        <div key={b.id} className={`widget ${pinned.includes(b.id) ? "pinned" : ""}`}>
          <button
            className="pin-button"
            title={pinned.includes(b.id) ? t("Открепить") : t("Закрепить на главной")}
            aria-label={`${pinned.includes(b.id) ? t("Открепить") : t("Закрепить на главной")}: ${t(b.title)}`}
            aria-pressed={pinned.includes(b.id)}
            onClick={() => togglePin(b.id)}
          >
            {pinned.includes(b.id) ? <PinOff size={13} /> : <Pin size={13} />}
          </button>
          {b.node}
        </div>
      ))}
    </>
  );
}

export function ProblemList({ rows, hot = false, onOpen }: { rows: Cluster[]; hot?: boolean; onOpen: (c: Cluster) => void }) {
  if (!rows.length) return <Empty text={hot ? t("За последние сутки новых групп нет.") : undefined} />;
  return (
    <div className="problem-list">
      {rows.map((g, index) => (
        <button className="problem-row" key={g.id} onClick={() => onOpen(g)}>
          <span className={`problem-rank ${index === 0 ? "first" : ""}`}>{String(index + 1).padStart(2, "0")}</span>
          <span className="problem-name">
            <strong>{g.title}</strong>
            <small>
              {g.location && (
                <>
                  <MapPin size={12} />
                  {g.location}
                  <span>·</span>
                </>
              )}
              {g.count} {plural(g.count, "обращение", "обращения", "обращений")}
              {hot && g.growth_24h > 0 && <span className="growth">+{g.growth_24h} {t("к вчера")}</span>}
            </small>
          </span>
          <Pill kind={g.priority}>{priorityLabels[g.priority]}</Pill>
          <ChevronRight size={16} />
        </button>
      ))}
    </div>
  );
}

function TodoBlock({
  todo,
  drill,
}: {
  todo: NonNullable<Overview["todo"]>;
  drill: (patch: Partial<UiFilters>) => void;
}) {
  const rows = [
    {
      key: "urgent",
      icon: Siren,
      tone: "urgent",
      count: todo.urgent_new,
      title: plural(todo.urgent_new, "срочное обращение ещё никто не взял", "срочных обращения ещё никто не взял", "срочных обращений ещё никто не взял"),
      hint: "Откройте и передайте в нужный отдел",
      patch: { priority: "high", status: "Новое", days: 0 } as Partial<UiFilters>,
    },
    {
      key: "review",
      icon: ShieldQuestion,
      tone: "review",
      count: todo.review,
      title: plural(todo.review, "обращение нужно проверить", "обращения нужно проверить", "обращений нужно проверить"),
      hint: "Система не уверена в теме — подтвердите или исправьте",
      patch: { review: true, status: "open", days: 0 } as Partial<UiFilters>,
    },
    {
      key: "stale",
      icon: AlarmClock,
      tone: "stale",
      count: todo.overdue ?? todo.stale,
      title:
        todo.overdue !== undefined
          ? plural(todo.overdue, "обращение просрочено", "обращения просрочены", "обращений просрочены")
          : plural(todo.stale, `обращение не решено больше ${todo.stale_days} дней`, `обращения не решены больше ${todo.stale_days} дней`, `обращений не решены больше ${todo.stale_days} дней`),
      hint: "Срок решения прошёл — напомните ответственному отделу",
      patch: (todo.overdue !== undefined ? { overdue: true, days: 0 } : { stale: true, days: 0 }) as Partial<UiFilters>,
    },
  ];
  const any = rows.some((r) => r.count > 0);
  return (
    <section className="panel todo-panel" aria-label={t("Что сделать сейчас")}>
      <div className="panel-heading">
        <div>
          <h2>{t("Что сделать сейчас")}</h2>
          <p>{any ? t("Нажмите на строку — откроется готовый список") : t("Срочных задач нет — всё разобрано")}</p>
        </div>
      </div>
      <div className="todo-list">
        {rows.map((r) => (
          <button key={r.key} className={`todo-row ${r.tone} ${r.count ? "" : "done"}`} onClick={() => drill(r.patch)} disabled={!r.count}>
            <span className="todo-icon">
              <r.icon size={18} />
            </span>
            <span className="todo-text">
              <strong>
                {r.count} {r.title}
              </strong>
              <small>{r.count ? t(r.hint) : t("Готово")}</small>
            </span>
            {r.count > 0 && <ChevronRight size={16} />}
          </button>
        ))}
      </div>
    </section>
  );
}

function AlertsBlock({
  alerts,
  drill,
  openItem,
}: {
  alerts: Alerts;
  drill: (patch: Partial<UiFilters>) => void;
  openItem: (id: string) => void;
}) {
  return (
    <section className="alerts-panel" aria-label={t("Оповещения")}>
      {alerts.spikes.slice(0, 3).map((s) => (
        <button key={s.department} className="alert-row spike" onClick={() => drill({ department: s.department, sentiment: "negative", days: 1 })}>
          <span className="alert-icon">
            <TrendingUp size={18} />
          </span>
          <span className="alert-text">
            <strong>
              {t("Всплеск жалоб")}: {t(s.department)} — {s.last_24h} {t("за сутки, в")} {String(s.ratio).replace(".", ",")} {t("раза больше обычного")}
            </strong>
            <small>
              {[s.places.length ? `${t("Где:")} ${s.places.join(", ")}` : "", s.problems.length ? `${t("О чём:")} ${s.problems.join("; ")}` : s.keywords.length ? `${t("Чаще пишут:")} ${s.keywords.join(", ")}` : ""]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </span>
          <ChevronRight size={16} />
        </button>
      ))}
      {alerts.critical.length > 0 && (
        <button
          className="alert-row critical"
          onClick={() => (alerts.critical.length === 1 ? openItem(alerts.critical[0].id) : drill({ priority: "high", status: "open", days: 1 }))}
        >
          <span className="alert-icon">
            <Siren size={18} />
          </span>
          <span className="alert-text">
            <strong>
              {alerts.critical.length} {t("срочных обращений за сутки: авария, нет воды или тепла, угроза людям")}
            </strong>
            <small>
              {[...new Set(alerts.critical.map((i) => [i.problem, i.location].filter(Boolean).join(" — ") || i.department))]
                .slice(0, 3)
                .join(" · ")}
              {alerts.telegram ? t(" · руководство получило оповещение в Telegram") : ""}
            </small>
          </span>
          <ChevronRight size={16} />
        </button>
      )}
    </section>
  );
}

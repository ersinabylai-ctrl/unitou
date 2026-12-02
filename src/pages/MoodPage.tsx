import { Activity, MessageSquare, ThumbsDown, ThumbsUp, TrendingDown, TrendingUp } from "lucide-react";
import { t } from "../lib/i18n";
import type { Backend } from "../lib/api";
import type { SentimentDashboard, UiFilters } from "../lib/types";
import { Empty, ErrorNote, Loading, Metric, useAsync } from "../components/ui";

// Дашборд 5 «Тональность и динамика»: настроение во времени, всплески с причинами,
// сравнение периодов, облако слов жалоб (ТЗ 3.8.2).
export default function MoodPage({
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
  const res = useAsync<SentimentDashboard>(() => backend.sentiment(filters), [backend, filters, version]);
  if (res.error) return <ErrorNote text={res.error} />;
  if (!res.data) return <Loading />;
  const { days, now, prev, departments, words, topics, spikes } = res.data;
  const maxWord = Math.max(1, ...words.map((w) => w.count));
  const minWord = Math.min(...words.map((w) => w.count), maxWord);
  const delta = (a: number, b: number | undefined) => (b === undefined ? undefined : { value: a - b, goodWhenUp: false, suffix: "" });
  return (
    <>
      <section className="metrics metrics-6" aria-label={t("Ключевые показатели")}>
        <Metric
          label={t("Настроение студентов")}
          value={`${now.mood > 0 ? "+" : ""}${now.mood}`}
          icon={Activity}
          tone="purple"
          hint={t("Доля добрых отзывов минус доля жалоб. Ниже нуля — жалоб больше, чем благодарностей.")}
          footer={prev ? `${t("Прошлый период:")} ${prev.mood > 0 ? "+" : ""}${prev.mood}` : t("За выбранный период")}
          delta={prev ? { value: now.mood - prev.mood, goodWhenUp: true, suffix: ` ${t(" п.п.").trim()}` } : undefined}
          onClick={() => drill({})}
        />
        <Metric
          label={t("Жалобы")}
          value={now.negative}
          icon={ThumbsDown}
          tone="orange"
          footer={prev ? `${t("Прошлый период:")} ${prev.negative}` : t("За выбранный период")}
          delta={delta(now.negative, prev?.negative)}
          onClick={() => drill({ sentiment: "negative" })}
        />
        <Metric
          label={t("Благодарности")}
          value={now.positive}
          icon={ThumbsUp}
          footer={prev ? `${t("Прошлый период:")} ${prev.positive}` : t("За выбранный период")}
          delta={prev ? { value: now.positive - prev.positive, goodWhenUp: true, suffix: "" } : undefined}
          onClick={() => drill({ sentiment: "positive" })}
        />
        <Metric
          label={t("Всего обращений")}
          value={now.total}
          icon={MessageSquare}
          footer={prev ? `${t("Прошлый период:")} ${prev.total}` : t("За выбранный период")}
          onClick={() => drill({})}
        />
      </section>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>{t("Настроение по дням")}</h2>
            <p>{t("Выше нуля — благодарностей больше, ниже — больше жалоб")}</p>
          </div>
        </div>
        <MoodChart days={days} />
      </section>
      <div className="detail-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>{t("Что тревожит студентов")}</h2>
              <p>{t("Слова, которые чаще всего встречаются в жалобах. Нажмите, чтобы найти обращения.")}</p>
            </div>
          </div>
          {words.length ? (
            <div className="word-cloud">
              {words.map((w) => {
                const k = maxWord === minWord ? 0.5 : (w.count - minWord) / (maxWord - minWord);
                return (
                  <button
                    key={w.word}
                    style={{ fontSize: `${12 + k * 18}px`, opacity: 0.55 + k * 0.45 }}
                    title={`${w.word}: ${w.count}`}
                    onClick={() => drill({ q: w.word, sentiment: "negative" })}
                  >
                    {w.word}
                  </button>
                );
              })}
            </div>
          ) : (
            <Empty />
          )}
        </section>
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>{t("Всплески негатива")}</h2>
              <p>{t("Сутки против среднего за неделю")}</p>
            </div>
          </div>
          {spikes.length ? (
            <div className="problem-list">
              {spikes.map((s) => (
                <button className="problem-row" key={s.department} onClick={() => drill({ department: s.department, sentiment: "negative", days: 1 })}>
                  <span className="problem-name">
                    <strong>
                      {t(s.department)}: {s.last_24h} · ×{String(s.ratio).replace(".", ",")}
                    </strong>
                    <small>{[...s.places, ...s.problems].slice(0, 4).join(" · ") || s.keywords.join(", ")}</small>
                  </span>
                  <TrendingUp size={16} className="spike-up" />
                </button>
              ))}
            </div>
          ) : (
            <Empty text={t("Резких всплесков нет.")} />
          )}
          {topics.length > 0 && (
            <>
              <div className="panel-heading sub">
                <div>
                  <h2>{t("Главные темы жалоб")}</h2>
                </div>
              </div>
              <div className="topic-chips">
                {topics.map((tp) => (
                  <button key={tp.name} onClick={() => drill({ q: tp.name, sentiment: "negative" })}>
                    {tp.name} <strong>{tp.count}</strong>
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>{t("Сравнение с прошлым периодом")}</h2>
            <p>{t("Где жалоб стало больше, а где меньше")}</p>
          </div>
        </div>
        <div className="table-scroll">
          <table className="compare-table">
            <thead>
              <tr>
                <th>{t("Подразделение")}</th>
                <th>{t("Жалобы")}</th>
                <th>{t("Было")}</th>
                <th>{t("Изменение")}</th>
                <th>{t("Настроение студентов")}</th>
              </tr>
            </thead>
            <tbody>
              {departments.map((d) => {
                const diff = d.negative - d.prev_negative;
                return (
                  <tr key={d.department} onClick={() => drill({ department: d.department, sentiment: "negative" })}>
                    <th scope="row">{t(d.department)}</th>
                    <td>{d.negative}</td>
                    <td>{d.prev_negative}</td>
                    <td className={diff > 0 ? "worse" : diff < 0 ? "better" : ""}>
                      {diff > 0 ? <TrendingUp size={13} /> : diff < 0 ? <TrendingDown size={13} /> : null} {diff > 0 ? `+${diff}` : diff}
                    </td>
                    <td>
                      {d.mood === null ? "—" : `${d.mood > 0 ? "+" : ""}${d.mood}`}
                      {d.prev_mood !== null && d.mood !== null && <small> ({d.prev_mood > 0 ? "+" : ""}{d.prev_mood})</small>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function MoodChart({ days }: { days: SentimentDashboard["days"] }) {
  if (!days.length) return <Empty />;
  const W = 900;
  const H = 220;
  const pad = 28;
  const x = (i: number) => pad + (days.length === 1 ? (W - 2 * pad) / 2 : (i * (W - 2 * pad)) / (days.length - 1));
  const y = (v: number) => H / 2 - (v / 100) * (H / 2 - 18);
  const path = days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.mood).toFixed(1)}`).join(" ");
  const step = Math.max(1, Math.ceil(days.length / 10));
  return (
    <div className="mood-chart">
      <svg viewBox={`0 0 ${W} ${H + 24}`} role="img" aria-label={t("Настроение по дням")}>
        {[100, 50, 0, -50, -100].map((v) => (
          <g key={v}>
            <line x1={pad} x2={W - pad} y1={y(v)} y2={y(v)} className={v === 0 ? "zero" : "grid"} />
            <text x={4} y={y(v) + 4} className="axis">
              {v > 0 ? `+${v}` : v}
            </text>
          </g>
        ))}
        <path d={path} className="mood-line" />
        {days.map((d, i) => (
          <g key={d.date}>
            <circle cx={x(i)} cy={y(d.mood)} r={3.5} className={d.mood < 0 ? "neg" : "pos"}>
              <title>{`${d.date}: ${d.mood > 0 ? "+" : ""}${d.mood} · ${d.negative}/${d.total}`}</title>
            </circle>
            {i % step === 0 && (
              <text x={x(i)} y={H + 18} textAnchor="middle" className="axis">
                {d.date.slice(8, 10)}.{d.date.slice(5, 7)}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}

import { t } from "../lib/i18n";
import { useState } from "react";
import { ArrowRight, ExternalLink, Flame, MapPin, Send } from "lucide-react";
import type { Backend } from "../lib/api";
import type { Cluster, Meta, UiFilters, User } from "../lib/types";
import { Empty, ErrorNote, fmtDate, Loading, Pill, plural, priorityLabels, statusKind, useAsync } from "../components/ui";

export default function ProblemsPage({
  backend,
  filters,
  version,
  meta,
  user,
  drill,
  onChanged,
  notify,
}: {
  backend: Backend;
  filters: UiFilters;
  version: number;
  meta: Meta;
  user: User;
  drill: (patch: Partial<UiFilters>) => void;
  onChanged: () => void;
  notify: (text: string) => void;
}) {
  const res = useAsync(() => backend.clusters(filters), [backend, filters, version]);
  if (res.error) return <ErrorNote text={res.error} />;
  if (!res.data) return <Loading />;
  const hotIds = new Set(res.data.hot.filter((h) => h.count >= 2).map((h) => h.id));
  return (
    <div className="problem-cards">
      {res.data.clusters.map((g) => (
        <ProblemCard
          key={g.id}
          g={g}
          hot={hotIds.has(g.id)}
          meta={meta}
          user={user}
          onDrill={() => drill({ cluster_id: g.id })}
          onAssign={async (department) => {
            try {
              const r = await backend.assign(g.id, department);
              notify(`Передано в «${department}»: ${r.updated} ${plural(r.updated, "обращение", "обращения", "обращений")}`);
              onChanged();
            } catch (e) {
              notify(e instanceof Error ? e.message : "Не удалось передать");
            }
          }}
        />
      ))}
      {!res.data.clusters.length && <Empty />}
    </div>
  );
}

function ProblemCard({
  g,
  hot,
  meta,
  user,
  onDrill,
  onAssign,
}: {
  g: Cluster;
  hot: boolean;
  meta: Meta;
  user: User;
  onDrill: () => void;
  onAssign: (department: string) => void;
}) {
  const [target, setTarget] = useState(g.department);
  const allowed = user.role === "department" ? [user.department ?? "", "Прочее"] : meta.departments.map((d) => d.name);
  return (
    <section className="panel problem-card">
      <div className="problem-card-top">
        <Pill kind={g.priority}>
          {priorityLabels[g.priority]} {t("приоритет")} · {Math.round(g.priority_score)}
        </Pill>
        <span>
          {hot && (
            <span className="hot-chip">
              <Flame size={12} /> {t("растёт")}
            </span>
          )}
          {g.count} {plural(g.count, "обращение", "обращения", "обращений")}
        </span>
      </div>
      <h2>{g.title}</h2>
      {g.location && (
        <p>
          <MapPin size={14} />
          {g.location}
        </p>
      )}
      <div className="cluster-summary">
        {g.negative} {t("негативных")} · {g.sources.length} {plural(g.sources.length, "источник", "источника", "источников")} · {t("за 24 ч")} +
        {g.last_24h} · {t("с")} {fmtDate(g.first_at)}
      </div>
      {g.priority_reasons.length > 0 && (
        <ul className="reason-chips">
          {g.priority_reasons.slice(0, 4).map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      <div className="problem-progress">
        <span>
          {t("Решено / закрыто ·")} <Pill kind={statusKind(g.status)}>{g.status}</Pill>
        </span>
        <strong>
          {g.resolved} / {g.count}
        </strong>
      </div>
      <progress value={g.resolved} max={g.count} />
      {g.links.length > 0 && (
        <div className="source-links">
          {g.links.slice(0, 3).map((l, n) => (
            <a key={l} href={l} target="_blank" rel="noreferrer noopener">
              <ExternalLink size={12} /> {t("источник")} {n + 1}
            </a>
          ))}
        </div>
      )}
      {user.can_edit && (
        <div className="assign-row">
          <select aria-label={t("Подразделение-исполнитель")} value={target} onChange={(e) => setTarget(e.target.value)}>
            {allowed.filter(Boolean).map((d) => (
              <option key={d} value={d}>{t(d)}</option>
            ))}
          </select>
          <button className="button secondary" onClick={() => onAssign(target)}>
            <Send size={14} /> {t("Передать")}
          </button>
        </div>
      )}
      <div className="problem-card-bottom">
        <span className="dept-tag">{t(g.department)}</span>
        <button className="text-button" onClick={onDrill}>
          {t("Разобрать")}
          <ArrowRight size={15} />
        </button>
      </div>
    </section>
  );
}

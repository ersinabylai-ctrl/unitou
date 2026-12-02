import { getLang, t, tn } from "../lib/i18n";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight, FileText, Lock, Radio, Search, Send, type LucideIcon } from "lucide-react";
import { priorityLabels as basePriority, sentimentLabels as baseSentiment } from "../lib/data";

// Подписи переводятся при каждом чтении — так работает переключение языка.
function translated<T extends Record<string, string>>(base: T): T {
  return new Proxy(base, { get: (o, k) => (typeof k === "string" && k in o ? t(o[k as keyof T]) : undefined) });
}
export const priorityLabels = translated(basePriority);
export const sentimentLabels = translated(baseSentiment);

export const appealLabels: Record<string, string> = translated({
  жалоба: "Жалоба",
  вопрос: "Вопрос",
  предложение: "Предложение",
  благодарность: "Благодарность",
  информация: "Информация",
});

export function fmtDate(s: string) {
  return new Intl.DateTimeFormat(getLang() === "kz" ? "kk-KZ" : "ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Almaty",
  }).format(new Date(s));
}

export function fmtHours(h: number | null | undefined) {
  if (h === null || h === undefined) return "—";
  if (h < 1) return "< 1 ч";
  if (h < 48) return `${Math.round(h)} ч`;
  return `${Math.round(h / 24)} дн`;
}

export function plural(n: number, one: string, few: string, many: string) {
  return tn(n, one, few, many);
}

export function statusKind(status: string) {
  return status === "Решено" || status === "Закрыто" ? "resolved" : status === "В работе" ? "working" : "new";
}

export function Pill({ kind, children }: { kind: string; children: ReactNode }) {
  return (
    <span className={`pill ${kind}`}>
      <span className="pill-dot" />
      {children}
    </span>
  );
}

export function SourceIcon({ source, direct = false }: { source: string; direct?: boolean }) {
  const s = source.toLowerCase();
  const kind = direct ? "direct" : s.includes("telegram") ? "telegram" : s.includes("сми") || s.includes("news") ? "news" : "";
  return (
    <span className={`source-icon ${kind}`}>
      {direct ? <Lock size={13} /> : kind === "telegram" ? <Send size={14} /> : kind === "news" ? <Radio size={14} /> : <FileText size={14} />}
    </span>
  );
}

export function Empty({ text = "По выбранным фильтрам обращений нет." }: { text?: string }) {
  return (
    <div className="empty">
      <Search size={30} />
      <strong>{t("Здесь пока ничего нет")}</strong>
      <span>{text}</span>
    </div>
  );
}

export function Loading() {
  return (
    <div className="empty" aria-busy="true">
      <span className="spinner" />
      <span>{t("Загружаем данные…")}</span>
    </div>
  );
}

export function Metric({
  label,
  value,
  icon: Icon,
  footer,
  tone = "",
  delta,
  onClick,
  hint,
  spark,
}: {
  hint?: string;
  spark?: number[];
  label: string;
  value: number | string;
  icon: LucideIcon;
  footer: string;
  tone?: string;
  delta?: { value: number | null | undefined; goodWhenUp?: boolean; suffix?: string };
  onClick: () => void;
}) {
  const d = delta?.value;
  const good = d !== null && d !== undefined && (delta?.goodWhenUp ? d >= 0 : d <= 0);
  return (
    <button className={`metric ${tone}`} onClick={onClick} title={hint}>
      <div className="metric-top">
        <span>{label}</span>
        <span className="metric-icon">
          <Icon size={18} />
        </span>
      </div>
      <strong>
        {value}
        {d !== null && d !== undefined && (
          <span className={`metric-delta ${good ? "good" : "bad"}`}>
            {d > 0 ? "+" : ""}
            {d}
            {delta?.suffix ?? "%"}
          </span>
        )}
      </strong>
      <div className="metric-footer">
        <span>{footer}</span>
        <ArrowUpRight size={14} />
      </div>
      {spark && spark.length > 1 && <Sparkline values={spark} />}
    </button>
  );
}

/** Маленький график последних дней внутри карточки показателя. */
export function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(...values);
  const min = Math.min(...values);
  const W = 120;
  const H = 34;
  const pts = values.map((v, i) => `${((i * W) / (values.length - 1)).toFixed(1)},${(H - 3 - ((v - min) / (max - min || 1)) * (H - 8)).toFixed(1)}`);
  return (
    <svg className="sparkline" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <polygon points={`0,${H} ${pts.join(" ")} ${W},${H}`} className="spark-area" />
      <polyline points={pts.join(" ")} className="spark-line" />
    </svg>
  );
}

/** Постоянный цвет подразделения: помогает быстро находить «своё» в списках. */
const DEPT_COLORS: Record<string, string> = {
  "Учебный процесс": "#3f6fa8",
  "Офис регистратора": "#556070",
  Общежития: "#2f7f6c",
  Питание: "#b8862f",
  "IT и цифровые сервисы": "#8a5fb3",
  "Стипендии и оплата": "#8a7440",
  Библиотека: "#6c8f3a",
  "Студенческая жизнь": "#b0617d",
  "Корпуса и инфраструктура": "#2f9a8a",
  "Здоровье и безопасность": "#c4554d",
  "Карьера и практика": "#4f7d3a",
  "Иностранные студенты": "#6a5acd",
  Прочее: "#7c7c7c",
};
export function deptColor(name: string) {
  return DEPT_COLORS[name] ?? "#8a9892";
}

/** Загрузка данных с отменой устаревших ответов. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: string; loading: boolean }>({
    data: null,
    error: "",
    loading: true,
  });
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: "" }));
    fn().then(
      (data) => alive && setState({ data, error: "", loading: false }),
      (e: unknown) =>
        alive && setState((s) => ({ ...s, error: e instanceof Error ? e.message : t("Ошибка загрузки"), loading: false })),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

export function ErrorNote({ text }: { text: string }) {
  return (
    <div className="error-note" role="alert">
      {text}
    </div>
  );
}

/** Срок решения: «просрочено 6 ч», «осталось 5 ч». Для решённых ничего не показываем. */
export function Deadline({ item }: { item: { hours_left?: number | null; overdue?: boolean; due_soon?: boolean } }) {
  if (item.hours_left === null || item.hours_left === undefined) return null;
  const h = Math.abs(item.hours_left);
  const text = h >= 48 ? `${Math.round(h / 24)} ${plural(Math.round(h / 24), "день", "дня", "дней")}` : `${Math.max(1, Math.round(h))} ${t("ч")}`;
  return (
    <span
      className={`deadline ${item.overdue ? "late" : item.due_soon ? "soon" : ""}`}
      title={item.overdue ? t("Срок решения уже прошёл") : t("Сколько осталось до срока решения")}
    >
      {item.overdue ? `${t("просрочено")} ${text}` : `${t("осталось")} ${text}`}
    </span>
  );
}

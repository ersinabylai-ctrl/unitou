import { t } from "../lib/i18n";
import { useEffect, useState } from "react";
import { ArrowRight, BookOpen, Building2, Check, GraduationCap, LogIn, Megaphone, MonitorPlay } from "lucide-react";
import { login, publicHealth } from "../lib/api";
import type { Health, User } from "../lib/types";
import LoginDots from "./LoginDots";

export default function Login({
  serverUp,
  onLogin,
  onDemo,
  onStudent,
}: {
  serverUp: boolean;
  onStudent: () => void;
  onLogin: (token: string, user: User) => void;
  onDemo: (role: "admin" | "teacher") => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState<Health | null>(null);
  const [who, setWho] = useState<Who>(() => {
    try {
      const saved = localStorage.getItem("unitou-who");
      return saved === "teacher" || saved === "admin" ? saved : "student";
    } catch {
      return "student";
    }
  });
  const pick = (w: Who) => {
    setWho(w);
    setError("");
    try {
      localStorage.setItem("unitou-who", w);
    } catch {
      /* без запоминания */
    }
  };
  const demoLogins = (health?.demo_logins ?? []).filter((u) => (who === "teacher" ? u.role === "teacher" : u.role !== "teacher"));

  useEffect(() => {
    if (!serverUp) return;
    void publicHealth().then(setHealth);
  }, [serverUp]);

  async function enter(u: string, p: string) {
    setBusy(true);
    setError("");
    try {
      const r = await login(u, p);
      onLogin(r.token, r.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Не удалось войти"));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await login(username.trim(), password);
      onLogin(r.token, r.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Не удалось войти"));
    } finally {
      setBusy(false);
    }
  }

  const entry = ENTRIES.find((e) => e.id === who)!;
  return (
    <div className="login-shell">
      <LoginDots />
      <form className="login-card login-roles" onSubmit={submit}>
        <div className="brand">
          <span className="brand-icon">
            <GraduationCap size={26} aria-hidden="true" />
          </span>
          <span>
            Uni<span className="brand-light">TOU</span>
            <small>{t("ГОЛОС СТУДЕНТОВ · ТОРАЙГЫРОВ УНИВЕРСИТЕТ")}</small>
          </span>
        </div>
        <h1>{t("Кто вы?")}</h1>
        <div className="role-picker" role="tablist" aria-label={t("Тип входа")}>
          {ENTRIES.map(({ id, title, icon: Icon }) => (
            <button
              type="button"
              key={id}
              role="tab"
              aria-selected={who === id}
              className={`role-tab ${who === id ? "on" : ""}`}
              onClick={() => pick(id)}
            >
              <Icon size={20} />
              <b>{t(title)}</b>
            </button>
          ))}
        </div>
        <div className="role-panel">
          <small className="role-caption">{t("Что доступно")}:</small>
          <ul className="role-features">
            {entry.features.map((f) => (
              <li key={f}>
                <Check size={14} /> {t(f)}
              </li>
            ))}
          </ul>
        </div>
        {who === "student" ? (
          <>
            <button type="button" className="button primary wide" onClick={onStudent}>
              <Megaphone size={16} /> {t("Открыть портал студента")} <ArrowRight size={16} />
            </button>
            <small className="fine-print">{t("Пароль не нужен: посты анонимные, телефоны и ИИН скрываются автоматически.")}</small>
          </>
        ) : serverUp ? (
          <>
            <label>
              {t("Логин")}
              <input autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder={who === "teacher" ? "teacher" : "admin"} required />
            </label>
            <label>
              {t("Пароль")}
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </label>
            {error && (
              <div className="error-note" role="alert">
                {error}
              </div>
            )}
            <button className="button primary wide" disabled={busy}>
              <LogIn size={16} /> {who === "teacher" ? t("Войти как преподаватель") : t("Войти в рабочее место")}
            </button>
            {health && who === "admin" && (
              <div className={`login-ai ${health.llm ? "on" : "off"}`}>
                <span className="dot" aria-hidden="true" />
                {health.llm ? t("ИИ (Gemini) подключён") : t("ИИ не подключён — администратор может вставить ключ на странице «Источники данных»")}
              </div>
            )}
            {demoLogins.length > 0 && (
              <div className="login-demo">
                <strong>{t("Учётные записи для проверки")}</strong>
                <small>{t("Нажмите, чтобы войти:")}</small>
                <div className="login-demo-grid">
                  {demoLogins.map((u) => (
                    <button type="button" key={u.login} disabled={busy} onClick={() => void enter(u.login, u.password)}>
                      <b>{ROLE_NAMES[u.role] ? t(ROLE_NAMES[u.role]) : u.role}</b>
                      <code>
                        {u.login} / {u.password}
                      </code>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="error-note">{t("Сервер UniTOU недоступен. Можно открыть демо-режим в браузере.")}</div>
        )}
        {who !== "student" && (
          <button type="button" className="button secondary wide" onClick={() => onDemo(who)}>
            <MonitorPlay size={16} /> {who === "teacher" ? t("Демо преподавателя без сервера") : t("Демо без сервера")}
          </button>
        )}
        <small className="fine-print">
          {t("UniTOU — учебный проект, не официальный сервис университета.")}
        </small>
      </form>
    </div>
  );
}

type Who = "student" | "teacher" | "admin";

const ENTRIES: { id: Who; title: string; icon: typeof Megaphone; features: string[] }[] = [
  {
    id: "student",
    title: "Студент",
    icon: Megaphone,
    features: [
      "Написать проблему, вопрос, идею или благодарность",
      "Поддержать голосом посты других студентов",
      "Видеть ответы служб и «Вы сказали — мы сделали»",
      "Помощник 24/7, карта кампуса с геолокацией, кабинеты",
    ],
  },
  {
    id: "teacher",
    title: "Преподаватель",
    icon: BookOpen,
    features: [
      "Вопросы и жалобы студентов об учёбе",
      "Публичный ответ студентам от имени преподавателя",
      "Сообщить о проблеме в аудитории: проектор, холод, Wi-Fi",
      "Сводка «что пишут об учёбе», карта кампуса и кабинеты",
    ],
  },
  {
    id: "admin",
    title: "Администрация",
    icon: Building2,
    features: [
      "Все обращения, проблемы, сроки и отчёты",
      "Ответы на портале и смена статусов",
      "ИИ-ассистент, настроение, карта кампуса и кабинеты",
      "Источники данных и настройки ИИ",
    ],
  },
];

const ROLE_NAMES: Record<string, string> = {
  admin: "Администратор",
  analyst: "Аналитик",
  department: "Сотрудник общежитий",
  viewer: "Только просмотр",
  teacher: "Преподаватель",
};

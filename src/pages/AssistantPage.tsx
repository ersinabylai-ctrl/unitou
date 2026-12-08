import { t } from "../lib/i18n";
import { useState } from "react";
import { ArrowRight, ArrowUpRight, CalendarDays, FileText, Sparkles } from "lucide-react";
import type { Backend } from "../lib/api";
import type { AskResult, Digest } from "../lib/types";
import { ErrorNote } from "../components/ui";

const SUGGESTIONS = [
  "Какие главные жалобы по общежитиям за неделю?",
  "Покажи негатив по расписанию и экзаменам",
  "Срочные проблемы за сегодня",
  "Обращения для проверки",
];

export default function AssistantPage({
  backend,
  llm,
  openItem,
}: {
  backend: Backend;
  llm: boolean;
  openItem: (id: string) => void;
}) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<AskResult | null>(null);
  const [digest, setDigest] = useState<Digest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function ask(q: string) {
    setQuestion(q);
    setBusy(true);
    setError("");
    try {
      setAnswer(await backend.ask(q));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Не удалось получить ответ"));
    } finally {
      setBusy(false);
    }
  }

  async function loadDigest(period: "day" | "week") {
    setBusy(true);
    setError("");
    try {
      setDigest(await backend.digest(period));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Не удалось собрать дайджест"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel assistant-panel">
      <span className="assistant-logo">
        <Sparkles size={30} />
      </span>
      <h2>{t("Что происходит в университете?")}</h2>
      <p className="assistant-intro">
        {llm
          ? t("Ассистент отвечает по собранным обращениям с помощью Gemini и показывает, на какие сообщения опирается.")
          : backend.mode === "server"
            ? `${t("Ключ Gemini не подключён: ассистент ищет обращения и считает сводку без языковой модели.")} ${t("Администратор может подключить бесплатный ключ Gemini кнопкой «Подключить ИИ» в боковой панели.")}`
            : "Демо-режим без сервера: локальный поиск и сводка по демонстрационным данным."}
      </p>
      <div className="suggestions">
        {SUGGESTIONS.map((q) => (
          <button key={q} onClick={() => ask(q)} disabled={busy}>
            {q}
            <ArrowUpRight size={15} />
          </button>
        ))}
      </div>
      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (question.trim()) ask(question.trim());
        }}
      >
        <input
          aria-label={t("Вопрос помощнику")}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={t("Например: что с общежитием № 3 за неделю?")}
          maxLength={500}
        />
        <button className="button primary" disabled={!question.trim() || busy} aria-label={t("Задать вопрос")}>
          {busy ? <span className="spinner small" /> : <ArrowRight size={19} />}
        </button>
      </form>
      {error && <ErrorNote text={error} />}
      {answer && (
        <div className="answer">
          <span className="answer-label">
            <Sparkles size={15} />
            {answer.mode.startsWith("gemini") ? t("Ответ ИИ") : t("Сводка по данным")}, {t("найдено")} {answer.found}
          </span>
          <p>{answer.answer}</p>
          <div className="answer-evidence">
            {answer.items.map((i) => (
              <button key={i.id} onClick={() => openItem(i.id)}>
                <FileText size={14} />
                {i.id}, {i.cluster_title || i.problem || i.department}
                <ArrowUpRight size={13} />
              </button>
            ))}
          </div>
          <small>{t("Ответ опирается только на обращения из базы. Проверяйте выводы по исходным карточкам.")}</small>
        </div>
      )}
      <div className="digest-actions">
        <button className="button secondary" onClick={() => loadDigest("day")} disabled={busy}>
          <CalendarDays size={15} /> {t("Дайджест за день")}
        </button>
        <button className="button secondary" onClick={() => loadDigest("week")} disabled={busy}>
          <CalendarDays size={15} /> {t("Дайджест за неделю")}
        </button>
      </div>
      {digest && (
        <div className="answer digest">
          <span className="answer-label">
            <CalendarDays size={15} /> {digest.days === 1 ? t("Дайджест за день") : t("Дайджест за неделю")}
            {digest.llm ? t(", ИИ-резюме") : ""}
          </span>
          <p className="pre">{digest.summary}</p>
          <div className="digest-grid">
            {digest.departments.map((d) => (
              <div key={d.department}>
                <strong>{d.department}</strong>
                <span>
                  {d.total} {t("обращ.")}, {t("негатив")} {d.negative}, {t("срочных")} {d.high}
                </span>
                {d.top_problems.map((p) => (
                  <small key={p.title + p.location}>
                    {p.title}
                    {p.location ? `, ${p.location}` : ""} — {p.count}
                  </small>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

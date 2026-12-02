import { t } from "../lib/i18n";
import { useEffect, useState } from "react";
import { Check, ExternalLink, Info, Lock, MapPin, Send, Trash2 } from "lucide-react";
import type { Backend } from "../lib/api";
import type { ItemDetail, Meta, User } from "../lib/types";
import {
  appealLabels,
  Deadline,
  ErrorNote,
  fmtDate,
  Loading,
  Pill,
  priorityLabels,
  sentimentLabels,
  SourceIcon,
} from "./ui";

const FIELD_LABELS: Record<string, string> = {
  department: "Подразделение",
  status: "Статус",
  sentiment: "Тональность",
  priority: "Приоритет",
};

export default function ItemModal({
  id,
  backend,
  meta,
  user,
  onChanged,
  onClose,
  notify,
}: {
  id: string;
  backend: Backend;
  meta: Meta;
  user: User;
  onChanged: () => void;
  onClose: () => void;
  notify: (text: string) => void;
}) {
  const [item, setItem] = useState<ItemDetail | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  const [replyBy, setReplyBy] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let alive = true;
    setItem(null);
    backend.item(id).then(
      (d) => alive && setItem(d),
      (e: Error) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [id, backend]);

  async function update(field: "department" | "status" | "sentiment" | "priority", value: string) {
    if (!item) return;
    setSaving(true);
    try {
      await backend.patch(item.id, { [field]: value });
      setItem(await backend.item(item.id));
      onChanged();
      notify(backend.mode === "server" ? "Изменение сохранено и записано в историю" : "Изменения сохранены в этом браузере");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Не удалось сохранить");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!item) return;
    // Без window.confirm: двойное нажатие подтверждает удаление.
    setSaving(true);
    try {
      await backend.remove(item.id);
      onChanged();
      notify("Запись удалена");
      onClose();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Не удалось удалить");
      setSaving(false);
    }
  }

  async function draft() {
    if (!item) return;
    try {
      const d = await backend.replyDraft(item.id);
      setReply(d.text);
      setReplyBy(d.by);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Не удалось подготовить ответ");
    }
  }

  async function send() {
    if (!item || !reply?.trim()) return;
    setSending(true);
    try {
      const r = await backend.sendReply(item.id, reply.trim());
      notify(
        r.status === "sent"
          ? t("Ответ отправлен студенту")
          : r.status === "demo"
            ? t("Демо-режим: ответ сохранён в карточке, студенту не отправлялся")
            : `${t("Не отправлено:")} ${r.error}`,
      );
      setReply(null);
      setItem(await backend.item(item.id));
    } catch (e) {
      notify(e instanceof Error ? e.message : "Не удалось отправить");
    } finally {
      setSending(false);
    }
  }

  if (error) return <ErrorNote text={error} />;
  if (!item) return <Loading />;
  const readOnly = !user.can_edit || saving;
  return (
    <>
      <div className="eyebrow">
        {t("ОБРАЩЕНИЕ")} · {item.id}
        {item.is_direct && (
          <span className="direct-badge">
            <Lock size={11} /> Direct
          </span>
        )}
      </div>
      <h2>{item.cluster_title || item.cluster?.title || item.problem || t("Обращение")}</h2>
      <div className="modal-meta">
        <SourceIcon source={item.source_name} direct={item.is_direct} />
        {item.source_name} · {fmtDate(item.published_at)}
        <span className="language">{item.language}</span>
        <span className="subtle-chip">{appealLabels[item.appeal_type] ?? item.appeal_type}</span>
      </div>
      <StatusPath status={item.status} history={item.history} published={item.published_at} />
      {item.hours_left !== null && item.hours_left !== undefined && (
        <p className="modal-deadline">
          {t("Срок решения —")} {item.sla_hours} {t("ч с момента публикации:")} <Deadline item={item} />
        </p>
      )}
      <blockquote>{item.text}</blockquote>
      {item.url && (
        <a className="text-button original-link" href={item.url} target="_blank" rel="noreferrer noopener">
          <ExternalLink size={14} /> {t("Открыть оригинал")}
        </a>
      )}
      <div className="modal-badges">
        <Pill kind={item.sentiment}>
          {sentimentLabels[item.sentiment]}
          {Math.abs(item.sentiment_score) >= 0.6 ? (item.sentiment_score < 0 ? t(" · сильно") : t(" · очень")) : ""}
        </Pill>
        <Pill kind={item.priority}>
          <span title={`Оценка срочности ${Math.round(item.priority_score)} из 100`}>{priorityLabels[item.priority]} {t("приоритет")}</span>
        </Pill>
        <span
          className={`subtle-chip ${item.needs_review ? "warn" : ""}`}
          title={`Уверенность ${Math.round(item.confidence * 100)}%`}
        >
          {item.confidence >= 0.8 ? t("Тема определена уверенно") : item.confidence >= 0.6 ? t("Тема скорее верна") : t("Тема под вопросом")}
        </span>
      </div>
      <div className="explanation">
        <Info size={18} />
        <div>
          <strong>{item.needs_review ? t("Проверьте тему и отдел — система не уверена") : t("Почему так определено")}</strong>
          <p>{item.explanation}</p>
          <small className="classified-by">
            {item.classified_by?.startsWith("gemini")
              ? t("Разобрано автоматически по смыслу текста")
              : item.classified_by?.startsWith("operator")
                ? `Проверено сотрудником: ${item.classified_by.replace("operator:", "")}`
                : item.classified_by === "rules"
                  ? t("Определено по ключевым словам")
                  : "Пример данных"}
          </small>
        </div>
      </div>
      {item.priority_reasons.length > 0 && (
        <div className="reasons">
          <strong>{t("Почему такая срочность")}</strong>
          <ul>
            {item.priority_reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="edit-fields">
        <label>
          {t("Подразделение")}
          <select disabled={readOnly} value={item.department} onChange={(e) => update("department", e.target.value)}>
            {meta.departments.map((d) => (
              <option key={d.name} value={d.name}>{t(d.name)}</option>
            ))}
          </select>
        </label>
        <label>
          {t("Статус")}
          <select disabled={readOnly} value={item.status} onChange={(e) => update("status", e.target.value)}>
            {meta.statuses.map((s) => (
              <option key={s} value={s}>{t(s)}</option>
            ))}
          </select>
        </label>
        <label>
          {t("Тональность")}
          <select disabled={readOnly} value={item.sentiment} onChange={(e) => update("sentiment", e.target.value)}>
            {Object.entries(sentimentLabels).map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Приоритет")}
          <select disabled={readOnly} value={item.priority} onChange={(e) => update("priority", e.target.value)}>
            {Object.entries(priorityLabels).map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      {(item.location || item.object) && (
        <p className="modal-location">
          <MapPin size={15} />
          {[item.location, item.object].filter(Boolean).join(" · ")}
        </p>
      )}
      {item.is_direct && user.can_edit && user.can_read_direct && (
        <div className="reply-box">
          <strong>{t("Ответ студенту")}</strong>
          {item.replies?.map((r, n) => (
            <p key={n} className={`reply-sent ${r.status}`}>
              {r.status === "sent" ? <Check size={13} /> : r.status === "demo" ? "◌" : "!"} {fmtDate(r.at)} · {r.username}: {r.text}
              {r.status === "demo" ? ` — ${t("демо, не отправлено")}` : ""}
              {r.error ? ` — ${r.error}` : ""}
            </p>
          ))}
          {!item.reply_channel ? (
            <p className="fine-print">{t("Ответить можно, когда подключён бот, через который пришло обращение (Telegram или WhatsApp).")}</p>
          ) : reply === null ? (
            <button className="button" onClick={draft}>
              {t("Подготовить ответ")}
            </button>
          ) : (
            <>
              <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={4} aria-label={t("Текст ответа")} />
              <small className="classified-by">
                {replyBy === "gemini" ? t("Черновик составлен автоматически — проверьте перед отправкой.") : t("Шаблон по статусу — при необходимости поправьте.")}{" "}
                {t("Ответ уйдёт студенту только после вашего нажатия.")}
              </small>
              <div className="reply-actions">
                <button className="button primary" onClick={send} disabled={sending || !reply.trim()}>
                  <Send size={14} /> {t("Отправить студенту")}
                </button>
                <button className="text-button" onClick={() => setReply(null)}>
                  {t("Отмена")}
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {item.history.length > 0 && (
        <div className="history">
          <strong>{t("История изменений")}</strong>
          <ul>
            {item.history.map((h, n) => (
              <li key={n}>
                {fmtDate(h.at)} · {h.username}: {t(FIELD_LABELS[h.field] ?? h.field)} «{h.old_value}» → «{h.new_value}»
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="fine-print">
        {backend.mode === "server"
          ? t("Решения ИИ носят рекомендательный характер: итог определяет сотрудник. Персональные данные в тексте скрыты.")
          : "Демонстрационная запись. Изменения сохраняются только в этом браузере."}
      </p>
      {user.role === "admin" && (
        <button className="text-button danger" onDoubleClick={remove} title={t("Удаление по запросу студента")}>
          <Trash2 size={14} /> {t("Удалить запись (двойной щелчок)")}
        </button>
      )}
    </>
  );
}

const PATH = ["Новое", "Передано", "В работе", "Решено", "Закрыто"] as const;
const PATH_LABELS: Record<string, string> = {
  Новое: "Получено",
  Передано: "Передано в отдел",
  "В работе": "В работе",
  Решено: "Решено",
  Закрыто: "Закрыто",
};

function StatusPath({ status, history, published }: { status: string; history: ItemDetail["history"]; published: string }) {
  const current = PATH.indexOf(status as (typeof PATH)[number]);
  const when = (s: string) => (s === "Новое" ? published : history.find((h) => h.field === "status" && h.new_value === s)?.at);
  return (
    <ol className="status-path" aria-label={t("Путь обращения")}>
      {PATH.map((s, i) => {
        const at = i <= current ? when(s) : undefined;
        return (
          <li key={s} className={i < current ? "done" : i === current ? "current" : ""}>
            <span className="sp-dot">{i < current ? <Check size={11} /> : i + 1}</span>
            <span className="sp-label">{t(PATH_LABELS[s])}</span>
            {at && <small>{fmtDate(at)}</small>}
          </li>
        );
      })}
    </ol>
  );
}

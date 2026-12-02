import { t } from "../lib/i18n";
import { useEffect, useMemo, useState } from "react";
import { CheckCheck, ChevronUp, ExternalLink, MapPin, Send } from "lucide-react";
import { KIND_LABEL, type PortalApi, type PortalPost, type PortalStats } from "../lib/portal";
import type { User } from "../lib/types";
import { ErrorNote, Loading } from "../components/ui";

const STATUSES = ["Новое", "Передано", "В работе", "Решено", "Закрыто"];

// Работа сотрудников с открытым порталом: публичные ответы, статусы, о чём пишут чаще всего.
export default function PortalPage({
  api,
  user,
  openItem,
  openStudent,
}: {
  api: PortalApi;
  user: User;
  openItem: (id: string) => void;
  openStudent: () => void;
}) {
  const [filter, setFilter] = useState<"" | "open" | "answered">("open");
  const [posts, setPosts] = useState<PortalPost[] | null>(null);
  const [stats, setStats] = useState<PortalStats | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const dept = user.role === "department" ? user.department ?? "" : "";
  const canEdit = user.role !== "viewer";

  useEffect(() => {
    setError("");
    api.posts({ sort: "top", status: filter, department: dept }).then(setPosts, (e: Error) => setError(e.message));
    api.stats().then(setStats, () => setStats(null));
  }, [api, filter, dept, version]);

  const unanswered = useMemo(() => posts?.filter((p) => !p.reply).length ?? 0, [posts]);
  const maxTheme = Math.max(1, ...(stats?.themes.map((x) => x.weight) ?? [1]));

  return (
    <div className="campus-layout">
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>{t("Студенческий портал")}</h2>
            <p>{t("Открытая лента: студенты пишут и голосуют, служба отвечает публично. Каждый пост — обычное обращение в общей базе.")}</p>
          </div>
          <button className="button secondary" onClick={openStudent}>
            <ExternalLink size={15} /> {t("Открыть как студент")}
          </button>
        </div>
        {stats && (
          <div className="portal-kpis">
            <div><b>{stats.posts}</b><span>{t("постов за 30 дней")}</span></div>
            <div><b>{stats.votes}</b><span>{t("голосов")}</span></div>
            <div><b>{stats.posts ? Math.round((100 * stats.answered) / stats.posts) : 0}%</b><span>{t("с публичным ответом")}</span></div>
            <div><b>{stats.median_reply_hours != null ? `${stats.median_reply_hours} ${t("ч")}` : "—"}</b><span>{t("медиана до ответа")}</span></div>
          </div>
        )}
        {stats && stats.themes.length > 0 && (
          <div className="portal-themes">
            <strong>{t("О чём пишут (с учётом голосов)")}</strong>
            {stats.themes.map((x) => (
              <div key={x.department} className="portal-theme">
                <span>{t(x.department)}</span>
                <i style={{ width: `${(100 * x.weight) / maxTheme}%` }} />
                <b>{x.weight}</b>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>{filter === "open" ? t("Ждут решения") : filter === "answered" ? t("С ответом") : t("Все посты")}</h2>
            <p>{dept ? `${t("Показаны посты службы")} «${t(dept)}».` : t("Сначала те, за которые проголосовало больше студентов.")} {unanswered ? `${t("Без ответа")}: ${unanswered}.` : ""}</p>
          </div>
          <div className="chip-row">
            <button className={filter === "open" ? "on" : ""} onClick={() => setFilter("open")}>{t("Не решено")}</button>
            <button className={filter === "answered" ? "on" : ""} onClick={() => setFilter("answered")}>{t("С ответом")}</button>
            <button className={filter === "" ? "on" : ""} onClick={() => setFilter("")}>{t("Все")}</button>
          </div>
        </div>
        {error && <ErrorNote text={error} />}
        {!posts && !error && <Loading />}
        <div className="room-list">
          {posts?.map((p) => (
            <StaffPost key={p.id} post={p} api={api} canEdit={canEdit} openItem={openItem} onSaved={() => setVersion((v) => v + 1)} />
          ))}
          {posts && !posts.length && <p className="source-note">{t("Постов нет.")}</p>}
        </div>
      </section>
    </div>
  );
}

function StaffPost({
  post,
  api,
  canEdit,
  openItem,
  onSaved,
}: {
  post: PortalPost;
  api: PortalApi;
  canEdit: boolean;
  openItem: (id: string) => void;
  onSaved: () => void;
}) {
  const [text, setText] = useState(post.reply ?? "");
  const [status, setStatus] = useState(post.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = text.trim() !== (post.reply ?? "") || status !== post.status;
  return (
    <div className="portal-post">
      <div className="portal-votes">
        <ChevronUp size={18} />
        <b>{post.votes}</b>
      </div>
      <div className="room-main">
        <div className="sp-post-meta">
          <span className={`sp-kind kind-${post.kind}`}>{t(KIND_LABEL[post.kind])}</span>
          <span>{t(post.department)}</span>
          {post.location && (
            <span>
              <MapPin size={12} /> {post.location}
            </span>
          )}
          <span className="sp-muted">{new Date(post.created_at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}</span>
          {post.item_id && (
            <button className="text-button" onClick={() => openItem(post.item_id!)}>
              {t("Карточка обращения")}
            </button>
          )}
        </div>
        <p className="portal-text">{post.text}</p>
        {canEdit ? (
          <div className="portal-reply-form">
            <textarea
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t("Публичный ответ от имени службы: что сделали или когда сделаете")}
              aria-label={t("Публичный ответ")}
            />
            <div className="portal-reply-actions">
              <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t("Статус")}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(s)}
                  </option>
                ))}
              </select>
              <button
                className="button primary"
                disabled={busy || !changed}
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    await api.reply(post.id, { reply: text.trim() !== (post.reply ?? "") ? text.trim() : undefined, status: status !== post.status ? status : undefined });
                    onSaved();
                  } catch (e) {
                    setError(e instanceof Error ? e.message : t("Не удалось сохранить"));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Send size={14} /> {post.reply ? t("Обновить ответ") : t("Опубликовать ответ")}
              </button>
            </div>
            {error && <ErrorNote text={error} />}
          </div>
        ) : (
          post.reply && (
            <div className="sp-reply">
              <strong>
                <CheckCheck size={14} /> {post.replied_by}
              </strong>
              <p>{post.reply}</p>
            </div>
          )
        )}
      </div>
    </div>
  );
}

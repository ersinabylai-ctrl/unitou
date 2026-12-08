import { t, type Lang } from "../lib/i18n";
import RoleShell, { type ShellNavItem } from "./RoleShell";
import CampusMap from "./CampusMap";
import FloorPlan from "./FloorPlan";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  CheckCheck,
  ChevronUp,
  CircleHelp,
  Clock,
  DoorOpen,
  Heart,
  Layers,
  Lightbulb,
  MapPin,
  Megaphone,
  Phone,
  Search,
  Send,
  TriangleAlert,
} from "lucide-react";
import { BUILDINGS, OFFICES, buildingById, telLink } from "../lib/campus";
import { KIND_LABEL, type BotAnswer, type PortalApi, type PortalPost, type PortalStats, type PostKind } from "../lib/portal";

type Tab = "feed" | "write" | "bot" | "done" | "map" | "floors" | "rooms";

const KIND_ICON = { issue: TriangleAlert, question: CircleHelp, idea: Lightbulb, praise: Heart } as const;
const KIND_HINT: Record<PostKind, string> = {
  issue: "Что-то не работает или мешает учиться",
  question: "Не знаете, куда обратиться",
  idea: "Как сделать университет лучше",
  praise: "Сказать спасибо службе или преподавателю",
};

function ago(iso: string) {
  const h = (Date.now() - Date.parse(iso)) / 3600_000;
  if (h < 1) return t("только что");
  if (h < 24) return `${Math.round(h)} ${t("ч назад")}`;
  const d = Math.round(h / 24);
  return `${d} ${t("дн. назад")}`;
}

function statusClass(s: string) {
  return s === "Решено" || s === "Закрыто" ? "done" : s === "Новое" ? "new" : "work";
}

export interface ShellProps {
  lang: Lang;
  switchLang: (l: Lang) => void;
  theme: "light" | "dark";
  setTheme: (t: "light" | "dark") => void;
}

const STUDENT_NAV: ShellNavItem<Tab>[] = [
  { id: "feed", label: "Лента", icon: Megaphone },
  { id: "write", label: "Написать", icon: Send },
  { id: "bot", label: "Помощник 24/7", icon: Bot },
  { id: "done", label: "Вы сказали — мы сделали", icon: CheckCheck },
  { id: "floors", label: "Карта корпуса А", icon: Layers },
  { id: "rooms", label: "Кабинеты", icon: DoorOpen },
];
const STUDENT_TEXT: Record<Tab, [string, string]> = {
  feed: ["Лента студентов", "Пишите анонимно и поддерживайте голосом то, что важно и вам: чем больше голосов, тем быстрее берут в работу. Ответ службы видят все."],
  write: ["Написать", "Проблема, вопрос, идея или благодарность — пост увидит нужная служба."],
  bot: ["Помощник 24/7", "Кабинеты, телефоны, кампусы и справки — ответ сразу, в любое время."],
  done: ["Вы сказали — мы сделали", "Что уже изменилось благодаря постам студентов."],
  map: ["Карта кампуса", "Корпуса и кампусы на карте. Включите геолокацию, чтобы увидеть, где вы и что рядом."],
  floors: ["Карта корпуса А", "Главный корпус: 5 этажей. Найдите кабинет по номеру и сообщите о проблеме прямо с плана."],
  rooms: ["Кабинеты", "Куда идти: кабинет, часы приёма и телефон."],
};

export default function StudentPortal({ api, onStaff, ...shell }: { api: PortalApi; onStaff: () => void } & ShellProps) {
  const [tab, setTab] = useState<Tab>(() => (location.hash.includes("floors") || location.hash.includes("map") ? "floors" : location.hash.includes("bot") ? "bot" : "feed"));
  const [stats, setStats] = useState<PortalStats | null>(null);
  const [version, setVersion] = useState(0);
  const [draft, setDraft] = useState<{ kind: PostKind; text: string }>({ kind: "issue", text: "" });

  useEffect(() => {
    api.stats().then(setStats, () => setStats(null));
  }, [api, version]);

  return (
    <RoleShell
      {...shell}
      nav={STUDENT_NAV}
      page={tab}
      setPage={setTab}
      title={STUDENT_TEXT[tab][0]}
      subtitle={STUDENT_TEXT[tab][1]}
      roleLabel="Студент"
      userName="Студент"
      tagline="Голос студентов"
      exitLabel="Сменить вход"
      onExit={onStaff}
      account={{
        rows: [
          ["Вход", "Анонимный, без пароля"],
          ["Роль", "Студент"],
          ["Идентификатор", "Хранится только в этом браузере"],
        ],
        notes: ["Посты без имени", "Телефоны, ИИН и e-mail скрываются автоматически", "Не больше 5 постов в час"],
      }}
    >
      {tab === "feed" && stats && (
        <div className="sp-stats light">
          <div><b>{stats.posts}</b><span>{t("постов за месяц")}</span></div>
          <div><b>{stats.posts ? Math.round((100 * stats.answered) / stats.posts) : 0}%</b><span>{t("получили ответ")}</span></div>
          <div><b>{stats.median_reply_hours != null ? `${Math.round(stats.median_reply_hours)} ${t("ч")}` : "—"}</b><span>{t("обычно отвечают за")}</span></div>
          <div><b>{stats.done}</b><span>{t("уже решено")}</span></div>
        </div>
      )}
      {tab === "feed" && <Feed api={api} version={version} onWrite={() => setTab("write")} onChanged={() => setVersion((v) => v + 1)} />}
      {tab === "write" && (
        <WriteForm
          api={api}
          draft={draft}
          setDraft={setDraft}
          onDone={() => {
            setDraft({ kind: "issue", text: "" });
            setVersion((v) => v + 1);
            setTab("feed");
          }}
        />
      )}
      {tab === "bot" && (
        <BotChat
          api={api}
          onPost={(text, kind) => {
            setDraft({ kind, text });
            setTab("write");
          }}
        />
      )}
      {tab === "done" && <Done api={api} version={version} />}
      {tab === "map" && <CampusMap onFloors={() => setTab("floors")} />}
      {tab === "floors" && (
        <FloorPlan
          onReport={(text) => {
            setDraft({ kind: "issue", text });
            setTab("write");
          }}
        />
      )}
      {tab === "rooms" && <Rooms />}
    </RoleShell>
  );
}

export function PostCard({ post, api, onUpdate }: { post: PortalPost; api: PortalApi; onUpdate: (p: PortalPost) => void }) {
  const Icon = KIND_ICON[post.kind];
  const [busy, setBusy] = useState(false);
  return (
    <article className={`sp-post kind-${post.kind}`}>
      <button
        className={`sp-vote ${post.voted ? "on" : ""}`}
        disabled={busy}
        aria-pressed={post.voted}
        aria-label={post.voted ? t("Убрать голос") : t("Поддержать")}
        onClick={async () => {
          setBusy(true);
          try {
            onUpdate(await api.vote(post.id));
          } finally {
            setBusy(false);
          }
        }}
      >
        <ChevronUp size={20} />
        <b>{post.votes}</b>
      </button>
      <div className="sp-post-body">
        <div className="sp-post-meta">
          <span className={`sp-kind kind-${post.kind}`}>
            <Icon size={13} /> {t(KIND_LABEL[post.kind])}
          </span>
          <span className={`sp-status ${statusClass(post.status)}`}>{t(post.status)}</span>
          <span>{t(post.department)}</span>
          {post.location && (
            <span>
              <MapPin size={12} /> {post.location}
            </span>
          )}
          <span className="sp-muted">{ago(post.created_at)}</span>
          {post.author_role === "teacher" && <span className="sp-teacher">{t("Преподаватель")}</span>}
          {post.mine && <span className="sp-mine">{t("ваш пост")}</span>}
        </div>
        <p>{post.text}</p>
        {post.reply && (
          <div className="sp-reply">
            <strong>
              <CheckCheck size={14} /> {post.replied_by ?? t("Ответ службы")}
              {post.replied_at && <span className="sp-muted">, {ago(post.replied_at)}</span>}
            </strong>
            <p>{post.reply}</p>
          </div>
        )}
      </div>
    </article>
  );
}

function Feed({ api, version, onWrite, onChanged }: { api: PortalApi; version: number; onWrite: () => void; onChanged: () => void }) {
  const [sort, setSort] = useState<"top" | "new">("top");
  const [kind, setKind] = useState<PostKind | "">("");
  const [status, setStatus] = useState<"" | "open" | "answered">("");
  const [q, setQ] = useState("");
  const [posts, setPosts] = useState<PortalPost[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const id = setTimeout(() => {
      api.posts({ sort, kind, status, q }).then(setPosts, (e: Error) => setError(e.message));
    }, q ? 250 : 0);
    return () => clearTimeout(id);
  }, [api, sort, kind, status, q, version]);
  const update = (p: PortalPost) => {
    setPosts((list) => list?.map((x) => (x.id === p.id ? p : x)) ?? null);
    onChanged();
  };
  return (
    <section>
      <div className="sp-toolbar">
        <label className="sp-search">
          <Search size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Поиск: столовая, Wi-Fi, кампус…")} aria-label={t("Поиск по постам")} />
        </label>
        <div className="chip-row">
          <button className={sort === "top" ? "on" : ""} onClick={() => setSort("top")}>{t("Популярные")}</button>
          <button className={sort === "new" ? "on" : ""} onClick={() => setSort("new")}>{t("Новые")}</button>
        </div>
      </div>
      <div className="chip-row sp-filters">
        <button className={!kind ? "on" : ""} onClick={() => setKind("")}>{t("Все")}</button>
        {(Object.keys(KIND_LABEL) as PostKind[]).map((k) => (
          <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{t(KIND_LABEL[k])}</button>
        ))}
        <span className="sp-sep" />
        <button className={status === "open" ? "on" : ""} onClick={() => setStatus(status === "open" ? "" : "open")}>{t("Ещё не решено")}</button>
        <button className={status === "answered" ? "on" : ""} onClick={() => setStatus(status === "answered" ? "" : "answered")}>{t("С ответом")}</button>
      </div>
      {error && <p className="error-note">{error}</p>}
      {!posts && !error && <span className="spinner" />}
      <div className="sp-list">
        {posts?.map((p) => <PostCard key={p.id} post={p} api={api} onUpdate={update} />)}
        {posts && !posts.length && (
          <div className="sp-empty">
            <p>{t("Здесь пока пусто.")}</p>
            <button className="button primary" onClick={onWrite}>{t("Написать первым")}</button>
          </div>
        )}
      </div>
    </section>
  );
}

export function WriteForm({
  api,
  draft,
  setDraft,
  onDone,
}: {
  api: PortalApi;
  draft: { kind: PostKind; text: string };
  setDraft: (d: { kind: PostKind; text: string }) => void;
  onDone: () => void;
}) {
  const [similar, setSimilar] = useState<PortalPost[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<PortalPost | null>(null);
  // Как в Unitu: перед публикацией показываем похожие посты — проще поддержать, чем дублировать.
  useEffect(() => {
    const words = draft.text.toLowerCase().match(/[a-zа-яёәғқңөұүһі-]{5,}/gi) ?? [];
    if (words.length < 2) {
      setSimilar([]);
      return;
    }
    const id = setTimeout(async () => {
      const all = await api.posts({ sort: "top" }).catch(() => [] as PortalPost[]);
      const stems = [...new Set(words.map((w) => w.slice(0, 5)))];
      setSimilar(
        all
          .map((p) => ({ p, n: stems.filter((s) => p.text.toLowerCase().includes(s)).length }))
          .filter((x) => x.n >= 2)
          .sort((a, b) => b.n - a.n)
          .slice(0, 3)
          .map((x) => x.p),
      );
    }, 400);
    return () => clearTimeout(id);
  }, [api, draft.text]);

  if (sent)
    return (
      <section className="sp-card sp-sent">
        <CheckCheck size={30} />
        <h2>{t("Опубликовано!")}</h2>
        <p>
          {t("Пост передан службе")} «{t(sent.department)}». {t("Ответ появится в ленте — вы увидите его по пометке «ваш пост».")}
        </p>
        <button className="button primary" onClick={onDone}>{t("К ленте")}</button>
      </section>
    );

  return (
    <section className="sp-card">
      <h2>{t("Что хотите сообщить?")}</h2>
      <div className="sp-kinds">
        {(Object.keys(KIND_LABEL) as PostKind[]).map((k) => {
          const Icon = KIND_ICON[k];
          return (
            <button key={k} className={`sp-kind-pick kind-${k} ${draft.kind === k ? "on" : ""}`} onClick={() => setDraft({ ...draft, kind: k })} aria-pressed={draft.kind === k}>
              <Icon size={20} />
              <b>{t(KIND_LABEL[k])}</b>
              <small>{t(KIND_HINT[k])}</small>
            </button>
          );
        })}
      </div>
      <label className="sp-label" htmlFor="sp-text">{t("Опишите подробно: где, что случилось, с какого времени")}</label>
      <textarea
        id="sp-text"
        rows={5}
        maxLength={2000}
        value={draft.text}
        onChange={(e) => setDraft({ ...draft, text: e.target.value })}
        placeholder={t("Например: в кампусе № 2 на 3 этаже вторую неделю нет горячей воды по вечерам")}
      />
      <small className="sp-muted">{t("Пост анонимный. Не пишите ИИН, телефоны и фамилии — система всё равно их скроет.")} {draft.text.length}/2000</small>
      {similar.length > 0 && (
        <div className="sp-similar">
          <strong>{t("Похоже, об этом уже писали — поддержите голосом:")}</strong>
          {similar.map((p) => (
            <PostCard key={p.id} post={p} api={api} onUpdate={(n) => setSimilar((s) => s.map((x) => (x.id === n.id ? n : x)))} />
          ))}
        </div>
      )}
      {error && <p className="error-note">{error}</p>}
      <button
        className="button primary wide"
        disabled={busy || draft.text.trim().length < 10}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            setSent(await api.create(draft.kind, draft.text));
          } catch (e) {
            setError(e instanceof Error ? e.message : t("Не удалось отправить"));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Send size={16} /> {t("Опубликовать")}
      </button>
    </section>
  );
}

const QUICK = ["Где психолог?", "Как заселиться в кампус?", "Не работает Wi-Fi", "Кто поможет с практикой?", "Где взять справку 086?"];

const STOP = new Set(["почему", "когда", "можно", "нужно", "где", "есть", "будет", "сейчас", "очень", "какой", "какая", "какие", "который", "этот", "только", "через", "после", "кто", "что", "как"]);

/** Уже отвеченные посты портала, похожие на вопрос: помощник показывает готовый ответ службы, не тратя запрос к ИИ. */
async function findAnswered(api: PortalApi, question: string): Promise<PortalPost[]> {
  const words = (question.toLowerCase().match(/[a-zа-яёәғқңөұүһі-]{4,}/gi) ?? []).filter((w) => !STOP.has(w));
  const stems = [...new Set(words.map((w) => w.slice(0, 5)))];
  if (!stems.length) return [];
  const need = Math.min(2, stems.length);
  const answered = await api.posts({ status: "answered", sort: "top" }).catch(() => [] as PortalPost[]);
  return answered
    .filter((p) => p.reply)
    .map((p) => ({ p, n: stems.filter((s) => p.text.toLowerCase().includes(s)).length }))
    .filter((x) => x.n >= need)
    .sort((a, b) => b.n - a.n || b.p.votes - a.p.votes)
    .slice(0, 2)
    .map((x) => x.p);
}

export function BotChat({ api, onPost }: { api: PortalApi; onPost: (text: string, kind: PostKind) => void }) {
  const [msgs, setMsgs] = useState<({ from: "me"; text: string } | { from: "bot"; a: BotAnswer; q: string; prior: PortalPost[] })[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [msgs]);
  const send = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setQ("");
      setMsgs((m) => [...m, { from: "me", text: clean }]);
      setBusy(true);
      try {
        const [a, prior] = await Promise.all([api.ask(clean), findAnswered(api, clean)]);
        setMsgs((m) => [...m, { from: "bot", a, q: clean, prior }]);
      } catch (e) {
        setMsgs((m) => [...m, { from: "bot", q: clean, prior: [], a: { answer: e instanceof Error ? e.message : t("Ошибка"), known: false, sources: [], mode: "error", suggest_post: true, department: null } }]);
      } finally {
        setBusy(false);
      }
    },
    [api],
  );
  return (
    <section className="sp-card sp-chat">
      <div className="sp-chat-head">
        <span className="sp-bot-avatar"><Bot size={20} /></span>
        <div>
          <strong>{t("Помощник UniTOU")}</strong>
          <small>{t("Отвечает круглосуточно. Если такой вопрос уже задавали, сразу покажет ответ.")}</small>
        </div>
      </div>
      <div className="sp-chat-log" aria-live="polite">
        {!msgs.length && <p className="sp-muted">{t("Спросите что угодно об учёбе и кампусе или выберите вопрос ниже.")}</p>}
        {msgs.map((m, i) =>
          m.from === "me" ? (
            <div key={i} className="sp-msg me">{m.text}</div>
          ) : (
            <div key={i} className="sp-msg bot">
              {m.a.known || !m.prior.length ? <p>{m.a.answer}</p> : <p>{t("Похожий вопрос уже задавали. Вот что ответили:")}</p>}
              {m.a.sources.length > 0 && (
                <small className="sp-muted">
                  <MapPin size={12} /> {m.a.sources.map((s) => s.where).join(", ")}
                </small>
              )}
              {m.prior.length > 0 && (
                <div className="sp-prior">
                  {m.a.known && <strong>{t("Об этом уже спрашивали:")}</strong>}
                  {m.prior.map((p) => (
                    <div key={p.id} className="sp-prior-item">
                      <p className="sp-prior-q">«{p.text}»</p>
                      <p className="sp-prior-a">
                        <CheckCheck size={13} /> <b>{p.replied_by ?? t(p.department)}:</b> {p.reply}
                      </p>
                    </div>
                  ))}
                </div>
              )}
              {m.a.suggest_post && !m.prior.length && (
                <button className="text-button" onClick={() => onPost(m.q, "question")}>
                  <Send size={13} /> {t("Задать вопрос службам на портале")}
                </button>
              )}
            </div>
          ),
        )}
        {busy && <div className="sp-msg bot"><span className="spinner small" /></div>}
        <div ref={end} />
      </div>
      <div className="chip-row">
        {QUICK.map((x) => (
          <button key={x} onClick={() => send(t(x))} disabled={busy}>{t(x)}</button>
        ))}
      </div>
      <form
        className="sp-ask"
        onSubmit={(e) => {
          e.preventDefault();
          void send(q);
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Напишите вопрос…")} aria-label={t("Вопрос помощнику")} maxLength={500} />
        <button className="button primary" disabled={busy || !q.trim()} aria-label={t("Отправить")}>
          <Send size={16} />
        </button>
      </form>
    </section>
  );
}

function Done({ api, version }: { api: PortalApi; version: number }) {
  const [posts, setPosts] = useState<PortalPost[] | null>(null);
  useEffect(() => {
    api.posts({ status: "done", sort: "new" }).then(setPosts, () => setPosts([]));
  }, [api, version]);
  return (
    <section>
      <div className="sp-card sp-intro">
        <h2>{t("Вы сказали — мы сделали")}</h2>
        <p>{t("Что уже изменилось благодаря постам студентов. Каждая карточка — исходный пост и ответ службы.")}</p>
      </div>
      {!posts && <span className="spinner" />}
      <div className="sp-done-grid">
        {posts?.map((p) => (
          <article key={p.id} className="sp-done">
            <div className="sp-done-said">
              <small>{t("Студенты сказали")}, {p.votes} {t("голосов")}</small>
              <p>{p.text}</p>
            </div>
            <div className="sp-done-did">
              <small><CheckCheck size={13} /> {p.replied_by ?? t(p.department)}</small>
              <p>{p.reply ?? t("Решено.")}</p>
            </div>
          </article>
        ))}
        {posts && !posts.length && <p className="sp-muted">{t("Пока нет решённых постов.")}</p>}
      </div>
    </section>
  );
}

export function Rooms() {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const list = useMemo(
    () =>
      OFFICES.filter((o) => !needle || `${o.name} ${o.room ?? ""} ${o.what}`.toLowerCase().includes(needle)).sort(
        (a, b) => Number(!a.room) - Number(!b.room),
      ),
    [needle],
  );
  return (
    <section>
      <div className="sp-card sp-intro">
        <h2>{t("Куда идти")}</h2>
        <label className="sp-search">
          <Search size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Найти: психолог, справка, А-117, Wi-Fi…")} aria-label={t("Поиск кабинета или службы")} />
        </label>
      </div>
      <div className="room-list">
        {list.map((o) => {
          const b = buildingById(o.building);
          return (
            <div className="room-row" key={o.id}>
              <div className={`room-code ${o.room ? "" : "unknown"}`}>
                {o.room ?? b?.short ?? "—"}
                <small>{o.floor ?? (b ? `${t("корпус")} ${b.short}` : "")}</small>
              </div>
              <div className="room-main">
                <strong>{o.name}</strong>
                <p>{o.what}</p>
                <div className="room-meta">
                  {b && <span><MapPin size={13} /> {b.address.replace("Павлодар, ", "")}</span>}
                  {o.hours && <span><Clock size={13} /> {o.hours}</span>}
                  {(o.phones ?? []).map((p) => (
                    <a key={p} href={telLink(p)}><Phone size={13} /> {p}</a>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="sp-card sp-intro">
        <h2>{t("Корпуса и кампусы")}</h2>
        <div className="room-list">
          {BUILDINGS.map((b) => (
            <div className="room-row" key={b.id}>
              <div className="room-code">{b.short}</div>
              <div className="room-main">
                <strong>{b.name}</strong>
                <p>{b.address}. {b.facts.join(", ")}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

import { t } from "../lib/i18n";
import RoleShell, { type ShellNavItem } from "./RoleShell";
import CampusMap from "./CampusMap";
import FloorPlan from "./FloorPlan";
import { useEffect, useState } from "react";
import { ChartColumn, BookOpen, Bot, CheckCheck, DoorOpen, Layers, MessageSquare, Send, TriangleAlert } from "lucide-react";
import type { PortalApi, PortalPost, PortalStats, PostKind } from "../lib/portal";
import type { User } from "../lib/types";
import { BotChat, PostCard, Rooms, WriteForm, type ShellProps } from "./StudentPortal";

type Tab = "questions" | "report" | "summary" | "bot" | "map" | "floors" | "rooms";
const STUDY = "Учебный процесс";

// Кабинет преподавателя: вопросы студентов об учёбе, публичный ответ, сообщение о проблеме в аудитории.
const TEACHER_NAV: ShellNavItem<Tab>[] = [
  { id: "questions", label: "Вопросы студентов", icon: MessageSquare },
  { id: "report", label: "Сообщить о проблеме", icon: TriangleAlert },
  { id: "summary", label: "Что пишут об учёбе", icon: ChartColumn },
  { id: "bot", label: "Помощник", icon: Bot },
  { id: "floors", label: "Карта корпуса А", icon: Layers },
  { id: "rooms", label: "Кабинеты", icon: DoorOpen },
];
const TEACHER_TEXT: Record<Tab, [string, string]> = {
  questions: ["Вопросы студентов", "Вопросы и жалобы студентов об учёбе. Ваш ответ видят все студенты, подпись — «Преподаватель»."],
  report: ["Сообщить о проблеме", "Не работает проектор, холодно, нет Wi-Fi, сломана доска — пост увидит нужная служба, он будет помечен «Преподаватель»."],
  summary: ["Что пишут об учёбе", "Главные темы студентов за 30 дней с учётом голосов."],
  bot: ["Помощник", "Кабинеты, телефоны, кампусы и справки — ответ сразу."],
  map: ["Карта кампуса", "Корпуса и кампусы на карте. Включите геолокацию, чтобы увидеть, где вы."],
  floors: ["Карта корпуса А", "Главный корпус: 5 этажей. Отметьте аудиторию, где что-то сломалось."],
  rooms: ["Кабинеты", "Куда направить студента: кабинет, часы приёма и телефон."],
};

// Кабинет преподавателя: вопросы студентов об учёбе, публичный ответ, сообщение о проблеме в аудитории.
export default function TeacherPortal({ api, user, onLogout, ...shell }: { api: PortalApi; user: User; onLogout: () => void } & ShellProps) {
  const [tab, setTab] = useState<Tab>("questions");
  const [draft, setDraft] = useState<{ kind: PostKind; text: string }>({ kind: "issue", text: "" });
  const dept = user.department || STUDY;
  return (
    <RoleShell
      {...shell}
      nav={TEACHER_NAV}
      page={tab}
      setPage={setTab}
      title={TEACHER_TEXT[tab][0]}
      subtitle={TEACHER_TEXT[tab][1]}
      roleLabel="Преподаватель"
      userName={user.username === "teacher-demo" ? "Преподаватель" : user.username}
      tagline="Кабинет преподавателя"
      exitLabel="Выйти"
      onExit={onLogout}
      account={{
        rows: [
          ["Логин", user.username],
          ["Роль", "Преподаватель"],
          ["Раздел", dept],
        ],
        notes: ["Отвечает на вопросы студентов об учёбе", "Сообщает о проблемах в аудиториях", "Личные обращения и аналитика университета скрыты"],
      }}
      sideNote={
        <>
          <span className="demo-card-icon"><BookOpen size={19} /></span>
          <strong>{t("Только учебные вопросы")}</strong>
          <p>{t("Личные обращения студентов и аналитика всего университета преподавателю не видны.")}</p>
        </>
      }
    >
      {tab === "questions" && <Questions api={api} dept={dept} />}
      {tab === "report" && (
        <WriteForm api={api} draft={draft} setDraft={setDraft} onDone={() => { setDraft({ kind: "issue", text: "" }); setTab("questions"); }} />
      )}
      {tab === "summary" && <Summary api={api} dept={dept} />}
      {tab === "bot" && <BotChat api={api} onPost={(text, kind) => { setDraft({ kind, text }); setTab("report"); }} />}
      {tab === "map" && <CampusMap onFloors={() => setTab("floors")} />}
      {tab === "floors" && <FloorPlan onReport={(text) => { setDraft({ kind: "issue", text }); setTab("report"); }} />}
      {tab === "rooms" && <Rooms />}
    </RoleShell>
  );
}

function Questions({ api, dept }: { api: PortalApi; dept: string }) {
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [posts, setPosts] = useState<PortalPost[] | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    api.posts({ sort: "top", department: dept }).then(setPosts, () => setPosts([]));
  }, [api, dept, version]);
  const list = (posts ?? []).filter((p) => !onlyOpen || !p.reply);
  return (
    <section>
      <div className="chip-row">
        <button className={onlyOpen ? "on" : ""} onClick={() => setOnlyOpen(true)}>
          {t("Без ответа")} {posts ? `(${posts.filter((p) => !p.reply).length})` : ""}
        </button>
        <button className={!onlyOpen ? "on" : ""} onClick={() => setOnlyOpen(false)}>{t("Все")}</button>
      </div>
      {!posts && <span className="spinner" />}
      <div className="sp-list">
        {list.map((p) => (
          <div key={p.id} className="teacher-item">
            <PostCard post={p} api={api} onUpdate={(n) => setPosts((all) => all?.map((x) => (x.id === n.id ? n : x)) ?? null)} />
            <ReplyBox post={p} api={api} onSaved={() => setVersion((v) => v + 1)} />
          </div>
        ))}
        {posts && !list.length && (
          <div className="sp-empty">
            <CheckCheck size={26} />
            <p>{onlyOpen ? t("На все вопросы студентов уже есть ответ.") : t("Постов об учёбе пока нет.")}</p>
          </div>
        )}
      </div>
    </section>
  );
}

function ReplyBox({ post, api, onSaved }: { post: PortalPost; api: PortalApi; onSaved: () => void }) {
  const [open, setOpen] = useState(!post.reply);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!open)
    return (
      <button className="text-button teacher-reply-toggle" onClick={() => setOpen(true)}>
        <Send size={13} /> {t("Дополнить ответ")}
      </button>
    );
  return (
    <div className="teacher-reply">
      <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Ответ студентам: когда пересдача, где посмотреть, что изменится…")} aria-label={t("Ответ студентам")} />
      {error && <p className="error-note">{error}</p>}
      <button
        className="button primary"
        disabled={busy || text.trim().length < 3}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await api.reply(post.id, { reply: text.trim() });
            setText("");
            onSaved();
          } catch (e) {
            setError(e instanceof Error ? e.message : t("Не удалось сохранить"));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Send size={14} /> {t("Ответить публично")}
      </button>
    </div>
  );
}

function Summary({ api, dept }: { api: PortalApi; dept: string }) {
  const [s, setS] = useState<PortalStats | null>(null);
  useEffect(() => {
    api.stats(dept).then(setS, () => setS(null));
  }, [api, dept]);
  if (!s) return <span className="spinner" />;
  const max = Math.max(1, ...(s.problems ?? []).map((p) => p.weight));
  return (
    <section>
      <div className="sp-card">
        <h2>{t("Что студенты пишут об учёбе за 30 дней")}</h2>
        <div className="portal-kpis">
          <div><b>{s.posts}</b><span>{t("постов об учёбе")}</span></div>
          <div><b>{s.votes}</b><span>{t("голосов")}</span></div>
          <div><b>{s.posts ? Math.round((100 * s.answered) / s.posts) : 0}%</b><span>{t("с ответом")}</span></div>
          <div><b>{s.done}</b><span>{t("уже решено")}</span></div>
        </div>
        {(s.problems ?? []).length > 0 && (
          <div className="portal-themes">
            <strong>{t("Главные темы (с учётом голосов)")}</strong>
            {s.problems!.map((p) => (
              <div key={p.problem} className="portal-theme">
                <span>{p.problem}</span>
                <i style={{ width: `${(100 * p.weight) / max}%` }} />
                <b>{p.weight}</b>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// Студенческий портал: клиент сервера и офлайн-версия для демо.
// Как у Unitu: проблема / вопрос / идея / благодарность, голоса, публичный ответ службы,
// «Вы сказали — мы сделали». Как у Mainstay / EduBot: бот отвечает по базе знаний 24/7.
import { FAQ, PORTAL_SAMPLES } from "./knowledge";

export type PostKind = "issue" | "question" | "idea" | "praise";

export interface PortalPost {
  id: string;
  kind: PostKind;
  text: string;
  votes: number;
  voted: boolean;
  mine: boolean;
  author_role?: "student" | "teacher";
  created_at: string;
  status: string;
  department: string;
  location: string | null;
  reply: string | null;
  replied_at: string | null;
  replied_by: string | null;
  item_id: string | null;
}

export interface PortalStats {
  days: number;
  posts: number;
  answered: number;
  done: number;
  votes: number;
  median_reply_hours: number | null;
  themes: { department: string; weight: number }[];
  problems?: { problem: string; weight: number }[];
}

export interface BotAnswer {
  answer: string;
  known: boolean;
  sources: { id: string; q: string; where: string; department: string }[];
  mode: string;
  suggest_post: boolean;
  department: string | null;
}

export interface PostQuery {
  sort?: "top" | "new";
  kind?: PostKind | "";
  status?: "" | "open" | "answered" | "done";
  q?: string;
  department?: string;
}

export interface PortalApi {
  mode: "server" | "local";
  posts(q: PostQuery): Promise<PortalPost[]>;
  create(kind: PostKind, text: string): Promise<PortalPost>;
  vote(id: string): Promise<PortalPost>;
  reply(id: string, data: { reply?: string; status?: string; hidden?: boolean }): Promise<PortalPost>;
  stats(department?: string): Promise<PortalStats>;
  ask(question: string): Promise<BotAnswer>;
}

export const KIND_LABEL: Record<PostKind, string> = {
  issue: "Проблема",
  question: "Вопрос",
  idea: "Идея",
  praise: "Благодарность",
};

const API_BASE =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL?.replace(/\/$/, "") ?? "";

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

let memoryId = "";
/** Анонимный идентификатор студента: случайная строка в браузере, сервер хранит только хэш. */
export function studentId(): string {
  try {
    const s = store();
    let id = s?.getItem("unitou-student") ?? "";
    if (!id) {
      id = `s-${crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)}`;
      s?.setItem("unitou-student", id);
    }
    return id;
  } catch {
    memoryId ||= `s-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    return memoryId;
  }
}

export class PortalError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export class ServerPortal implements PortalApi {
  mode = "server" as const;
  constructor(private token: string | null = null) {}

  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("X-Student-Id", studentId());
    if (this.token) headers.set("Authorization", `Bearer ${this.token}`);
    if (init.body) headers.set("Content-Type", "application/json");
    const r = await fetch(`${API_BASE}${path}`, { ...init, headers });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new PortalError(r.status, data.error || `Ошибка ${r.status}`);
    return data as T;
  }

  async posts(q: PostQuery) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, String(v));
    return (await this.req<{ posts: PortalPost[] }>(`/api/portal/posts?${p}`)).posts;
  }
  create(kind: PostKind, text: string) {
    return this.req<PortalPost>("/api/portal/posts", { method: "POST", body: JSON.stringify({ kind, text }) });
  }
  vote(id: string) {
    return this.req<PortalPost>(`/api/portal/posts/${encodeURIComponent(id)}/vote`, { method: "POST" });
  }
  reply(id: string, data: { reply?: string; status?: string; hidden?: boolean }) {
    return this.req<PortalPost>(`/api/portal/posts/${encodeURIComponent(id)}/reply`, { method: "POST", body: JSON.stringify(data) });
  }
  stats(department = "") {
    return this.req<PortalStats>(`/api/portal/stats${department ? `?department=${encodeURIComponent(department)}` : ""}`);
  }
  ask(question: string) {
    return this.req<BotAnswer>("/api/portal/ask", { method: "POST", body: JSON.stringify({ question }) });
  }
}

// ---------- офлайн-демо ----------

const LOCAL_KEY = "unitou-portal-v2";
const DEMO_NOW = Date.parse("2026-10-28T18:00:00+05:00");

interface LocalPost extends Omit<PortalPost, "voted" | "mine"> {
  voters: string[];
  author: string;
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();

export function searchFaq(question: string, limit = 3) {
  const q = norm(question);
  return FAQ.map((e) => ({ e, hits: e.keys.filter((k) => q.includes(norm(k))).length }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, limit)
    .map((x) => x.e);
}

function maskPii(text: string) {
  return text
    .replace(/\b\d{12}\b/g, "[ИИН]")
    .replace(/(\+7|8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/g, "[телефон]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[e-mail]");
}

const DEPT_HINTS: [RegExp, string, string | null][] = [
  [/кампус|общежит|общаг|жатақхана|комнат|душ|прачечн/i, "Общежития", null],
  [/столов|буфет|кафе|обед|асхана/i, "Питание", "Столовая"],
  [/wi-?fi|вай-?фай|портал|кабинет студента|пароль|интернет/i, "IT и цифровые сервисы", null],
  [/расписан|экзамен|пар[аыу]\b|преподават|сесси|емтихан/i, "Учебный процесс", null],
  [/библиотек|учебник|кітапхана/i, "Библиотека", "Библиотека"],
  [/стипенди|оплат|грант|шәкіртақы/i, "Стипендии и оплата", null],
  [/практик|ваканс|стажиров|карьер/i, "Карьера и практика", null],
  [/психолог|турникет|пропуск|охран|медпункт|врач/i, "Здоровье и безопасность", null],
  [/лифт|аудитори|холодно|туалет|ремонт/i, "Корпуса и инфраструктура", null],
  [/турнир|клуб|мероприят|киберспорт|концерт/i, "Студенческая жизнь", null],
  [/справк|транскрипт|перевод|академ/i, "Офис регистратора", null],
  [/иностран|виза|international/i, "Иностранные студенты", null],
];

function guessPlace(text: string): string | null {
  const m = text.match(/(?:кампус|общежити)\w*\s*№\s*(\d)/i) || text.match(/(\d)[-\s]*\w*\s+(?:кампус|общежити)/i);
  if (m) return `Кампус № ${m[1]}`;
  if (/корпус\w*\s+А\b|главн\w*\s+корпус/i.test(text)) return "Корпус А";
  if (/чокина|шокина/i.test(text)) return "Корпус на Чокина, 139";
  return null;
}

export class LocalPortal implements PortalApi {
  mode = "local" as const;
  private rows: LocalPost[];

  /** role: кто пишет в демо — студент или преподаватель (пост преподавателя помечается). */
  constructor(private role: "student" | "teacher" = "student") {
    this.rows = LocalPortal.load();
  }

  static seed(): LocalPost[] {
    return PORTAL_SAMPLES.map(([kind, dep, place, , status, votes, hours, text, answer, after], i) => {
      const created = DEMO_NOW - hours * 3600_000;
      return {
        id: `P-DEMO${String(i + 1).padStart(2, "0")}`,
        kind: kind as PostKind,
        text,
        votes,
        voters: [],
        author: `demo-${i}`,
        created_at: new Date(created).toISOString(),
        status,
        department: dep,
        location: place,
        reply: answer,
        replied_at: answer && after != null ? new Date(created + after * 3600_000).toISOString() : null,
        replied_by: answer ? `Служба «${dep}»` : null,
        item_id: null,
      };
    });
  }

  static load(): LocalPost[] {
    try {
      const raw = store()?.getItem(LOCAL_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length < 2000) return parsed as LocalPost[];
      }
    } catch {
      /* демо-набор */
    }
    return LocalPortal.seed();
  }

  private save() {
    try {
      store()?.setItem(LOCAL_KEY, JSON.stringify(this.rows));
    } catch {
      /* только в памяти */
    }
  }

  private view(r: LocalPost): PortalPost {
    const me = studentId();
    const { voters, author, ...rest } = r;
    return { ...rest, voted: voters.includes(me), mine: author === me };
  }

  async posts(q: PostQuery) {
    const needle = (q.q ?? "").toLowerCase();
    let rows = this.rows.filter(
      (r) =>
        (!q.kind || r.kind === q.kind) &&
        (!q.department || r.department === q.department) &&
        (q.status !== "open" || !["Решено", "Закрыто"].includes(r.status)) &&
        (q.status !== "answered" || !!r.reply) &&
        (q.status !== "done" || ["Решено", "Закрыто"].includes(r.status)) &&
        (!needle || r.text.toLowerCase().includes(needle)),
    );
    rows = [...rows].sort((a, b) =>
      q.sort === "new" ? b.created_at.localeCompare(a.created_at) : b.votes - a.votes || b.created_at.localeCompare(a.created_at),
    );
    return rows.map((r) => this.view(r));
  }

  async create(kind: PostKind, text: string) {
    const clean = text.trim();
    if (clean.length < 10) throw new PortalError(400, "Опишите подробнее — хотя бы одно предложение.");
    if (/промокод|подпишись|казино|розыгрыш/i.test(clean)) throw new PortalError(400, "Похоже на рекламу — такой пост не опубликован.");
    const hit = DEPT_HINTS.find(([rx]) => rx.test(clean));
    const row: LocalPost = {
      id: `P-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
      kind,
      text: maskPii(clean),
      votes: 0,
      voters: [],
      author: studentId(),
      author_role: this.role,
      created_at: new Date().toISOString(),
      status: "Новое",
      department: hit?.[1] ?? "Прочее",
      location: guessPlace(clean) ?? hit?.[2] ?? null,
      reply: null,
      replied_at: null,
      replied_by: null,
      item_id: null,
    };
    this.rows.unshift(row);
    this.save();
    return this.view(row);
  }

  async vote(id: string) {
    const r = this.rows.find((x) => x.id === id);
    if (!r) throw new PortalError(404, "Пост не найден.");
    const me = studentId();
    r.voters = r.voters.includes(me) ? r.voters.filter((v) => v !== me) : [...r.voters, me];
    r.votes = Math.max(0, r.votes + (r.voters.includes(me) ? 1 : -1));
    this.save();
    return this.view(r);
  }

  async reply(id: string, data: { reply?: string; status?: string }) {
    const r = this.rows.find((x) => x.id === id);
    if (!r) throw new PortalError(404, "Пост не найден.");
    if (data.status) r.status = data.status;
    if (data.reply) {
      r.reply = data.reply.trim();
      r.replied_at = new Date().toISOString();
      r.replied_by = this.role === "teacher" ? "Преподаватель" : `Служба «${r.department}»`;
    }
    this.save();
    return this.view(r);
  }

  async stats(department = "") {
    const rows = department ? this.rows.filter((r) => r.department === department) : this.rows;
    const problems = new Map<string, number>();
    if (department)
      for (const r of rows)
        if (r.kind !== "praise") {
          const key = r.text.split(/[.!?]/)[0].slice(0, 70);
          problems.set(key, (problems.get(key) ?? 0) + Math.max(1, r.votes));
        }
    const hours = rows
      .filter((r) => r.reply && r.replied_at)
      .map((r) => (Date.parse(r.replied_at!) - Date.parse(r.created_at)) / 3600_000)
      .sort((a, b) => a - b);
    const themes = new Map<string, number>();
    for (const r of rows) if (r.kind === "issue" || r.kind === "question") themes.set(r.department, (themes.get(r.department) ?? 0) + Math.max(1, r.votes));
    return {
      days: 30,
      posts: rows.length,
      answered: rows.filter((r) => r.reply).length,
      done: rows.filter((r) => ["Решено", "Закрыто"].includes(r.status)).length,
      votes: rows.reduce((s, r) => s + r.votes, 0),
      median_reply_hours: hours.length ? Math.round(hours[Math.floor(hours.length / 2)] * 10) / 10 : null,
      themes: [...themes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([department, weight]) => ({ department, weight })),
      problems: [...problems.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([problem, weight]) => ({ problem, weight })),
    };
  }

  async ask(question: string) {
    const hits = searchFaq(question);
    return {
      answer: hits[0]?.a ??
        "Я пока не знаю точного ответа. Оставьте вопрос на портале — его увидит нужная служба и ответит публично. Срочно: колл-центр +7 705 118 60 21, Telegram-бот @TOU_FAQ_BOT.",
      known: hits.length > 0,
      sources: hits.map((h) => ({ id: h.id, q: h.q, where: h.where, department: h.department })),
      mode: "local",
      suggest_post: hits.length === 0,
      department: hits[0]?.department ?? null,
    };
  }
}

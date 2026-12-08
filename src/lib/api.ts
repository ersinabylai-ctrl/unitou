// Доступ к данным: сервер UniTOU или локальный демо-режим в браузере.
import { buildDocx, type DocBlock } from "./docx";
import {
  createSeed,
  csvExport,
  DEMO_TODAY,
  departments,
  importCsv,
  isItem,
  REVIEW_THRESHOLD,
  type Item,
} from "./data";
import type {
  ApiItem,
  AskResult,
  Cluster,
  CollectionLog,
  DepartmentStats,
  Digest,
  Health,
  ItemDetail,
  Meta,
  Operations,
  Overview,
  Place,
  Places,
  Alerts,
  SentimentDashboard,
  SourcesSummary,
  TaxonomyDepartment,
  Source,
  Stats,
  UiFilters,
  User,
} from "./types";

export interface ItemsPage {
  total: number;
  items: ApiItem[];
}

export interface Backend {
  mode: "server" | "local";
  me(): Promise<User>;
  health(): Promise<Health>;
  meta(): Promise<Meta>;
  overview(f: UiFilters): Promise<Overview>;
  items(f: UiFilters, page: number, size: number, sort?: string): Promise<ItemsPage>;
  item(id: string): Promise<ItemDetail>;
  patch(id: string, changes: Partial<Pick<ApiItem, "department" | "sentiment" | "priority" | "status">>): Promise<ApiItem>;
  remove(id: string): Promise<void>;
  clusters(f: UiFilters): Promise<{ clusters: Cluster[]; hot: Cluster[] }>;
  assign(clusterId: string, department: string, status?: string): Promise<{ updated: number }>;
  ask(question: string): Promise<AskResult>;
  digest(period: "day" | "week"): Promise<Digest>;
  importFile(file: File): Promise<{ added: number; duplicate: number; spam?: number; invalid?: number }>;
  download(kind: "csv" | "xlsx", f: UiFilters): Promise<void>;
  sources(): Promise<{ sources: Source[]; other: { name: string; type: string; items: number }[]; log: CollectionLog[]; summary?: SourcesSummary }>;
  runSource(id: string): Promise<{ status: string; added: number; duplicates: number; error: string | null }>;
  runAll(): Promise<{ started: boolean }>;
  addSource(type: "telegram" | "rss" | "news_query", value: string): Promise<Source>;
  updateSource(id: string, patch: { enabled?: boolean; config?: Record<string, unknown> }): Promise<Source>;
  operations(f: UiFilters): Promise<Operations>;
  places(f: UiFilters): Promise<Places>;
  alerts(): Promise<Alerts>;
  replyDraft(id: string): Promise<{ text: string; by: string; channel: string | null }>;
  sendReply(id: string, text: string): Promise<{ status: string; error: string | null }>;
  testAlerts(): Promise<{ sent: boolean }>;
  sentiment(f: UiFilters): Promise<SentimentDashboard>;
  taxonomy(): Promise<{ departments: TaxonomyDepartment[] }>;
  updateTaxonomy(name: string, data: { keywords: string[]; topics: string[]; responsible: string }): Promise<unknown>;
  reportDocx(period: "day" | "week"): Promise<void>;
  aiSettings(): Promise<AiSettings>;
  saveAiKey(key: string): Promise<AiSettings>;
  removeAiKey(hint?: string): Promise<AiSettings>;
  checkAiKeys(): Promise<AiSettings>;
  testAi(): Promise<AiTestResult>;
  relabelAi(): Promise<AiSettings>;
}

export interface AiSettings {
  enabled: boolean;
  source: "env" | "ui" | "file" | "none";
  keys?: number;
  hint: string | null;
  models: string[];
  key_states?: AiKeyState[];
  get_key_url: string;
  /** Сколько обращений разобрано по словам и ждёт ИИ. */
  pending?: number;
  relabel?: { running: boolean; done: number; total: number };
  relabel_started?: boolean;
}

export interface AiTestResult {
  ok: boolean;
  text: string;
  model: string | null;
  department: string;
  topic: string | null;
  sentiment: string;
  appeal_type: string;
  explanation: string;
  status: AiSettings;
}

export interface AiKeyState {
  hint: string;
  state: "ok" | "partial" | "quota" | "invalid";
  paused_models: string[];
  until: number | null;
  last_ok: number | null;
  origin?: "env" | "file" | "ui";
  removable?: boolean;
}

export const SLA_HOURS = { high: 24, medium: 72, low: 168 } as const;

export function slaInfo(i: { priority: keyof typeof SLA_HOURS; status: string; published_at: string }, now = Date.now()) {
  const hours = SLA_HOURS[i.priority] ?? 168;
  const due = Date.parse(i.published_at) + hours * 3600_000;
  const done = i.status === "Решено" || i.status === "Закрыто";
  const left = (due - now) / 3600_000;
  return {
    sla_hours: hours,
    due_at: new Date(due).toISOString(),
    hours_left: done ? null : Math.round(left * 10) / 10,
    overdue: !done && left < 0,
    due_soon: !done && left >= 0 && left <= 6,
  };
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// VITE_API_URL — адрес сервера, если фронтенд размещён отдельно; по умолчанию тот же домен.
const API_BASE =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL?.replace(/\/$/, "") ?? "";
const TOKEN_KEY = "unitou-token";

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function savedToken(): string | null {
  return safeStorage()?.getItem(TOKEN_KEY) ?? null;
}

export function clearToken() {
  safeStorage()?.removeItem(TOKEN_KEY);
}

export function filtersToQuery(f: UiFilters): URLSearchParams {
  const q = new URLSearchParams();
  q.set("days", String(f.days));
  for (const key of ["department", "source", "sentiment", "priority", "status"] as const)
    if (f[key] && f[key] !== "all") q.set(key, f[key]);
  if (f.review) q.set("review", "1");
  if (f.cluster_id) q.set("cluster_id", f.cluster_id);
  if (f.q) q.set("q", f.q);
  if (f.direct !== "include") q.set("direct", f.direct);
  if (f.stale) q.set("stale", "1");
  if (f.overdue) q.set("overdue", "1");
  if (f.location) q.set("location", f.location);
  return q;
}

type DownloadsApi = { save(req: { filename: string; data: Blob }): Promise<unknown> };
type ClaudeRuntime = { use(name: string): Promise<unknown> };

async function saveBlob(blob: Blob, name: string) {
  // В опубликованной демо-странице скачивание идёт через платформу (с подтверждением).
  const runtime = (window as unknown as { claude?: ClaudeRuntime }).claude;
  if (runtime?.use) {
    const downloads = (await runtime.use("downloads").catch(() => null)) as DownloadsApi | null;
    if (downloads) {
      try {
        await downloads.save({ filename: name, data: blob });
      } catch (e) {
        const code = (e as { code?: string })?.code;
        if (code !== "declined") throw new ApiError(400, "Не удалось сохранить файл.");
      }
      return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function serverAvailable(): Promise<boolean> {
  try {
    const r = await fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(3500) });
    return r.ok && (await r.json()).ok === true;
  } catch {
    return false;
  }
}

export async function publicHealth(): Promise<Health | null> {
  try {
    const r = await fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(3500) });
    return r.ok ? ((await r.json()) as Health) : null;
  } catch {
    return null;
  }
}

export async function login(username: string, password: string): Promise<{ token: string; user: User }> {
  const r = await fetch(`${API_BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.error || "Не удалось войти.");
  safeStorage()?.setItem(TOKEN_KEY, data.token);
  return data;
}

export class ServerBackend implements Backend {
  mode = "server" as const;
  constructor(private token: string, private onUnauthorized: () => void) {}

  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.token}`);
    if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
    const r = await fetch(`${API_BASE}${path}`, { ...init, headers });
    if (r.status === 401) {
      this.onUnauthorized();
      throw new ApiError(401, "Сессия истекла. Войдите снова.");
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(r.status, data.error || `Ошибка ${r.status}`);
    return data as T;
  }

  me() { return this.req<User>("/api/me"); }
  health() { return this.req<Health>("/api/health"); }
  meta() { return this.req<Meta>("/api/meta"); }
  overview(f: UiFilters) { return this.req<Overview>(`/api/overview?${filtersToQuery(f)}`); }
  items(f: UiFilters, page: number, size: number, sort = "date") {
    const q = filtersToQuery(f);
    q.set("page", String(page));
    q.set("page_size", String(size));
    q.set("sort", sort);
    return this.req<ItemsPage>(`/api/items?${q}`);
  }
  item(id: string) { return this.req<ItemDetail>(`/api/items/${encodeURIComponent(id)}`); }
  patch(id: string, changes: object) {
    return this.req<ApiItem>(`/api/items/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(changes) });
  }
  async remove(id: string) {
    await this.req(`/api/items/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
  clusters(f: UiFilters) { return this.req<{ clusters: Cluster[]; hot: Cluster[] }>(`/api/clusters?${filtersToQuery(f)}`); }
  assign(clusterId: string, department: string, status = "Передано") {
    return this.req<{ updated: number }>(`/api/clusters/${encodeURIComponent(clusterId)}/assign`, {
      method: "POST",
      body: JSON.stringify({ department, status }),
    });
  }
  ask(question: string) { return this.req<AskResult>("/api/ask", { method: "POST", body: JSON.stringify({ question }) }); }
  digest(period: "day" | "week") { return this.req<Digest>(`/api/digest?period=${period}`); }
  importFile(file: File) {
    const body = new FormData();
    body.append("file", file);
    return this.req<{ added: number; duplicate: number; spam: number; invalid: number }>("/api/import", { method: "POST", body });
  }
  async download(kind: "csv" | "xlsx", f: UiFilters) {
    const r = await fetch(`${API_BASE}/api/export.${kind}?${filtersToQuery(f)}`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!r.ok) throw new ApiError(r.status, "Не удалось выгрузить данные.");
    await saveBlob(await r.blob(), `unitou.${kind}`);
  }
  sources() { return this.req<Awaited<ReturnType<Backend["sources"]>>>("/api/sources"); }
  runSource(id: string) {
    return this.req<{ status: string; added: number; duplicates: number; error: string | null }>(
      `/api/sources/${encodeURIComponent(id)}/run`, { method: "POST" });
  }
  runAll() { return this.req<{ started: boolean }>("/api/sources/run", { method: "POST" }); }
  addSource(type: "telegram" | "rss" | "news_query", value: string) {
    return this.req<Source>("/api/sources", { method: "POST", body: JSON.stringify({ type, value }) });
  }
  updateSource(id: string, patch: { enabled?: boolean; config?: Record<string, unknown> }) {
    return this.req<Source>(`/api/sources/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });
  }
  operations(f: UiFilters) { return this.req<Operations>(`/api/operations?${filtersToQuery(f)}`); }
  places(f: UiFilters) { return this.req<Places>(`/api/places?${filtersToQuery(f)}`); }
  alerts() { return this.req<Alerts>("/api/alerts"); }
  replyDraft(id: string) {
    return this.req<{ text: string; by: string; channel: string | null }>(`/api/items/${encodeURIComponent(id)}/reply-draft`);
  }
  sendReply(id: string, text: string) {
    return this.req<{ status: string; error: string | null }>(`/api/items/${encodeURIComponent(id)}/reply`, {
      method: "POST",
      body: JSON.stringify({ text, confirm: true }),
    });
  }
  testAlerts() { return this.req<{ sent: boolean }>("/api/alerts/test", { method: "POST" }); }
  sentiment(f: UiFilters) { return this.req<SentimentDashboard>(`/api/sentiment?${filtersToQuery(f)}`); }
  taxonomy() { return this.req<{ departments: TaxonomyDepartment[] }>("/api/taxonomy"); }
  updateTaxonomy(name: string, data: { keywords: string[]; topics: string[]; responsible: string }) {
    return this.req<unknown>(`/api/taxonomy/${encodeURIComponent(name)}`, { method: "PUT", body: JSON.stringify(data) });
  }
  aiSettings() { return this.req<AiSettings>("/api/settings/ai"); }
  saveAiKey(key: string) { return this.req<AiSettings>("/api/settings/ai", { method: "PUT", body: JSON.stringify({ key }) }); }
  removeAiKey(hint?: string) { return this.req<AiSettings>(`/api/settings/ai${hint ? `?hint=${encodeURIComponent(hint)}` : ""}`, { method: "DELETE" }); }
  checkAiKeys() { return this.req<AiSettings>("/api/settings/ai", { method: "POST", body: JSON.stringify({ action: "check" }) }); }
  testAi() { return this.req<AiTestResult>("/api/settings/ai", { method: "POST", body: JSON.stringify({ action: "test" }) }); }
  relabelAi() { return this.req<AiSettings>("/api/settings/ai", { method: "POST", body: JSON.stringify({ action: "relabel" }) }); }
  async reportDocx(period: "day" | "week") {
    const r = await fetch(`${API_BASE}/api/report.docx?period=${period}`, { headers: { Authorization: `Bearer ${this.token}` } });
    if (!r.ok) throw new ApiError(r.status, "Не удалось сформировать отчёт.");
    await saveBlob(await r.blob(), period === "day" ? "unitou-otchet-den.docx" : "unitou-otchet-nedelya.docx");
  }
}

// ---------------- Локальный демо-режим ----------------

const LOCAL_KEY = "unitou-demo-v2";
const DAY = 86400000;
const RANK = { high: 3, medium: 2, low: 1 } as const;

export const localTeacher: User = {
  username: "teacher-demo",
  role: "teacher",
  role_label: "Преподаватель",
  department: "Учебный процесс",
  full_name: "Преподаватель",
  can_edit: false,
  can_read_direct: false,
};

export const localUser: User = {
  username: "demo",
  role: "analyst",
  role_label: "Демо-оператор",
  department: null,
  full_name: "Оператор",
  can_edit: true,
  can_read_direct: true,
};

function clusterId(i: Item) {
  return `${i.cluster}\u0000${i.location}`;
}

export function toApiItem(i: Item): ApiItem {
  const resolved = i.status === "Решено" || i.status === "Закрыто";
  return {
    id: i.id,
    source_id: i.source,
    source_type: "demo",
    source_name: i.source,
    url: i.direct ? null : (i.url ?? null),
    text: i.text,
    published_at: i.date,
    language: i.language,
    location: i.location,
    object: null,
    reactions: 0,
    is_direct: Boolean(i.direct),
    department: i.department,
    topic: null,
    problem: i.cluster.toLowerCase(),
    appeal_type: i.sentiment === "positive" ? "благодарность" : i.sentiment === "negative" ? "жалоба" : "информация",
    sentiment: i.sentiment,
    sentiment_score: i.sentiment === "negative" ? -0.6 : i.sentiment === "positive" ? 0.6 : 0,
    confidence: i.confidence,
    explanation: i.explanation,
    classified_by: "demo",
    priority: i.priority,
    priority_score: RANK[i.priority] * 25,
    priority_reasons: ["демонстрационная разметка"],
    status: i.status,
    cluster_id: clusterId(i),
    cluster_title: i.cluster,
    needs_review: i.confidence < REVIEW_THRESHOLD,
    transferred_at: i.status === "Новое" ? null : i.date,
    resolved_at: resolved ? i.date : null,
    ...slaInfo({ priority: i.priority, status: i.status, published_at: i.date }, DEMO_NOW),
  };
}

const DEMO_NOW = Date.parse(`${DEMO_TODAY}T18:00:00+05:00`);

const TAXONOMY_KEY = "unitou-taxonomy";
let memoryTaxonomy: Record<string, { keywords: string[]; topics: string[]; responsible: string }> | null = null;
function loadTaxonomy(): Record<string, { keywords: string[]; topics: string[]; responsible: string }> {
  if (memoryTaxonomy) return memoryTaxonomy;
  try {
    const v: unknown = JSON.parse(safeStorage()?.getItem(TAXONOMY_KEY) || "{}");
    memoryTaxonomy = v && typeof v === "object" ? (v as unknown as NonNullable<typeof memoryTaxonomy>) : {};
  } catch {
    memoryTaxonomy = {};
  }
  return memoryTaxonomy ?? {};
}

const defaultUiFiltersLocal: UiFilters = {
  days: 7, department: "all", source: "all", sentiment: "all", priority: "all", status: "all",
  review: false, cluster_id: "", q: "", direct: "include", stale: false, overdue: false, location: "",
};

/** Демо-обращения в официальный бот: персональные данные уже скрыты. */
function demoDirect(): Item[] {
  const at = (h: number) => new Date(DEMO_NOW - h * 3600_000).toISOString();
  return [
    { id: "DIRECT-DEMO-1", text: "Здравствуйте, я [имя], кампус № 2, комната 215 — вторую неделю нет горячей воды, соседка заболела. Мой номер [телефон].",
      source: "Direct (приватное обращение)", date: at(5), department: "Общежития", location: "Кампус № 2", sentiment: "negative",
      priority: "high", status: "Новое", confidence: 0.86, cluster: "Нет горячей воды в кампусе", language: "RU",
      explanation: "Личное обращение в бот университета: нет горячей воды в кампусе, есть заболевшая студентка.", direct: true },
    { id: "DIRECT-DEMO-2", text: "Меня не допускают к экзамену из-за ошибки в рейтинге, а экзамен завтра. ИИН [ИИН], группа ИС-21.",
      source: "Direct (приватное обращение)", date: at(20), department: "Учебный процесс", location: "Корпус А", sentiment: "negative",
      priority: "high", status: "Передано", confidence: 0.9, cluster: "Не допускают к экзамену", language: "RU",
      explanation: "Срочно: экзамен завтра, студент просит исправить рейтинг.", direct: true },
    { id: "DIRECT-DEMO-3", text: "Рақмет, кітапханада жаңа оқу залын ашып берді! Өте риза болдық.",
      source: "Direct (приватное обращение)", date: at(30), department: "Библиотека", location: "Библиотека", sentiment: "positive",
      priority: "low", status: "Решено", confidence: 0.88, cluster: "Новый читальный зал", language: "KZ",
      explanation: "Благодарность на казахском языке за новый читальный зал.", direct: true },
  ];
}

function summarize(rows: Item[]): Stats {
  const total = rows.length;
  const count = (fn: (i: Item) => boolean) => rows.filter(fn).length;
  const negative = count((i) => i.sentiment === "negative");
  const positive = count((i) => i.sentiment === "positive");
  const high = count((i) => i.priority === "high");
  const resolved = count((i) => i.status === "Решено" || i.status === "Закрыто");
  const review = count((i) => i.confidence < REVIEW_THRESHOLD);
  const pct = (n: number) => (total ? Math.round((1000 * n) / total) / 10 : 0);
  return {
    total, negative, positive, neutral: total - negative - positive,
    mood: Math.round(pct(positive) - pct(negative)),
    high, high_share: pct(high), resolved, resolved_share: pct(resolved),
    review, review_share: pct(review), direct: 0, direct_share: 0,
    avg_transfer_hours: null, avg_resolve_hours: null,
  };
}

export class LocalBackend implements Backend {
  mode = "local" as const;
  private rows: Item[];

  private replies = new Map<string, NonNullable<ItemDetail["replies"]>>();

  constructor() {
    this.rows = LocalBackend.load();
    if (!this.rows.some((r) => r.direct)) this.rows = [...demoDirect(), ...this.rows];
  }

  static load(): Item[] {
    try {
      const saved = safeStorage()?.getItem(LOCAL_KEY);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length <= 10000 && parsed.every(isItem)) return parsed;
      }
    } catch {
      /* повреждённые или недоступные данные — загружаем демо-набор */
    }
    return createSeed();
  }

  private save() {
    try {
      safeStorage()?.setItem(LOCAL_KEY, JSON.stringify(this.rows));
    } catch {
      /* хранилище недоступно — изменения действуют до закрытия страницы */
    }
  }

  private filter(f: UiFilters, shiftDays = 0): Item[] {
    const end = Date.parse(`${DEMO_TODAY}T23:59:59.999+05:00`) - shiftDays * DAY;
    const start = end - f.days * DAY;
    const q = f.q.toLocaleLowerCase();
    return this.rows.filter((i) => {
      const t = Date.parse(i.date);
      if (f.days > 0 && (t <= start || t > end)) return false;
      if (f.department !== "all" && i.department !== f.department) return false;
      if (f.source !== "all" && i.source !== f.source) return false;
      if (f.sentiment !== "all" && i.sentiment !== f.sentiment) return false;
      if (f.priority !== "all" && i.priority !== f.priority) return false;
      if (f.status === "done" && !(i.status === "Решено" || i.status === "Закрыто")) return false;
      if (f.status === "open" && (i.status === "Решено" || i.status === "Закрыто")) return false;
      if (!["all", "done", "open"].includes(f.status) && i.status !== f.status) return false;
      if (f.review && i.confidence >= REVIEW_THRESHOLD) return false;
      if (f.cluster_id && clusterId(i) !== f.cluster_id) return false;
      if (f.direct === "only" && !i.direct) return false;
      if (f.direct === "exclude" && i.direct) return false;
      if (f.stale && (i.status === "Решено" || i.status === "Закрыто" || t > Date.parse(`${DEMO_TODAY}T23:59:59+05:00`) - 3 * DAY)) return false;
      if (f.overdue && !slaInfo({ priority: i.priority, status: i.status, published_at: i.date }, DEMO_NOW).overdue) return false;
      if (f.location && i.location !== f.location) return false;
      if (q && !`${i.text} ${i.id} ${i.location} ${i.cluster}`.toLocaleLowerCase().includes(q)) return false;
      return true;
    });
  }

  private clusterList(rows: Item[]): Cluster[] {
    const groups = new Map<string, Item[]>();
    for (const r of rows) groups.set(clusterId(r), [...(groups.get(clusterId(r)) ?? []), r]);
    const latest = Date.parse(`${DEMO_TODAY}T23:59:59+05:00`);
    return [...groups.entries()]
      .map(([id, items]): Cluster => {
        const priority = items.some((r) => r.priority === "high") ? "high" : items.some((r) => r.priority === "medium") ? "medium" : "low";
        const last24 = items.filter((r) => Date.parse(r.date) > latest - DAY).length;
        const prev24 = items.filter((r) => Date.parse(r.date) > latest - 2 * DAY && Date.parse(r.date) <= latest - DAY).length;
        const dates = items.map((r) => r.date).sort();
        return {
          id, title: items[0].cluster, summary: null, department: items[0].department,
          location: items[0].location, priority, priority_score: RANK[priority] * 25 + Math.min(items.length, 20),
          priority_reasons: [`обращений в группе: ${items.length}`, "демонстрационная разметка"],
          status: items.every((r) => r.status === "Решено" || r.status === "Закрыто") ? "Решено" : "Новое",
          count: items.length, negative: items.filter((r) => r.sentiment === "negative").length,
          sources: [...new Set(items.map((r) => r.source))],
          resolved: items.filter((r) => r.status === "Решено" || r.status === "Закрыто").length,
          last_24h: last24, growth_24h: last24 - prev24, first_at: dates[0], last_at: dates.at(-1)!, links: [],
        };
      })
      .sort((a, b) => RANK[b.priority] - RANK[a.priority] || b.count - a.count);
  }

  async me() { return localUser; }
  async health(): Promise<Health> {
    return { ok: true, llm: false, model: null, collect_enabled: false, direct_bot: false, items: this.rows.length };
  }
  async meta(): Promise<Meta> {
    return {
      departments: departments.map((name) => ({ name, topics: [] })),
      statuses: ["Новое", "Передано", "В работе", "Решено", "Закрыто"],
      sentiments: ["negative", "neutral", "positive"],
      priorities: ["high", "medium", "low"],
      sources: [...new Set(this.rows.map((r) => r.source))].map((s) => ({ id: s, name: s, type: "demo" })),
      review_threshold: REVIEW_THRESHOLD,
      llm: false,
    };
  }
  async overview(f: UiFilters): Promise<Overview> {
    const rows = this.filter(f);
    const prev = f.days > 0 ? this.filter(f, f.days) : [];
    const stats = summarize(rows);
    stats.prev_total = prev.length;
    stats.growth = prev.length ? Math.round((1000 * (rows.length - prev.length)) / prev.length) / 10 : null;
    const byDay = new Map<string, { total: number; negative: number; positive: number }>();
    if (f.days > 0)
      for (let d = f.days - 1; d >= 0; d--) {
        const key = new Date(Date.parse(`${DEMO_TODAY}T12:00:00+05:00`) - d * DAY).toISOString().slice(0, 10);
        byDay.set(key, { total: 0, negative: 0, positive: 0 });
      }
    for (const r of rows) {
      const key = new Date(Date.parse(r.date) + 5 * 3600000).toISOString().slice(0, 10);
      const v = byDay.get(key) ?? { total: 0, negative: 0, positive: 0 };
      v.total++;
      if (r.sentiment === "negative") v.negative++;
      if (r.sentiment === "positive") v.positive++;
      byDay.set(key, v);
    }
    const count = (key: (i: Item) => string) => {
      const m = new Map<string, number>();
      for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
      return [...m.entries()].sort((a, b) => b[1] - a[1]);
    };
    const deps: DepartmentStats[] = departments.map((name) => {
      const sub = rows.filter((r) => r.department === name);
      const s = summarize(sub);
      return { name, ...s, rating: sub.length ? Math.round(0.6 * s.resolved_share + 40 * 0.5) : null };
    });
    const clusters = this.clusterList(rows);
    return {
      stats,
      by_day: [...byDay.entries()].sort().map(([date, v]) => ({ date, ...v })),
      by_source: count((r) => r.source).map(([name, total]) => ({ name, total })),
      by_location: count((r) => r.location).slice(0, 8).map(([name, total]) => ({
        name, total, negative: rows.filter((r) => r.location === name && r.sentiment === "negative").length,
      })),
      departments: deps,
      top_clusters: clusters.slice(0, 5),
      hot: this.clusterList(this.filter({ ...f, days: 1 })).sort((a, b) => b.count - a.count).slice(0, 5),
      todo: {
        urgent_new: this.filter({ ...f, days: 0, priority: "high", status: "Новое" }).length,
        review: this.filter({ ...f, days: 0, review: true, status: "open" }).length,
        stale: this.filter({ ...f, days: 0, stale: true }).length,
        overdue: this.filter({ ...f, days: 0, overdue: true }).length,
        stale_days: 3,
      },
      last_collected: null,
      llm: false,
    };
  }
  async items(f: UiFilters, page: number, size: number, sort = "date") {
    const rows = this.filter(f).sort((a, b) =>
      sort === "priority"
        ? RANK[b.priority] - RANK[a.priority] || Date.parse(b.date) - Date.parse(a.date)
        : sort === "confidence"
          ? a.confidence - b.confidence
          : Date.parse(b.date) - Date.parse(a.date),
    );
    return { total: rows.length, items: rows.slice(page * size, (page + 1) * size).map(toApiItem) };
  }
  async item(id: string): Promise<ItemDetail> {
    const row = this.rows.find((r) => r.id === id);
    if (!row) throw new ApiError(404, "Обращение не найдено.");
    const api = toApiItem(row);
    return {
      ...api,
      cluster: { id: api.cluster_id!, title: row.cluster, priority: row.priority, status: row.status },
      history: [],
      ...(row.direct ? { replies: this.replies.get(id) ?? [], reply_channel: "telegram" } : {}),
    };
  }
  async patch(id: string, changes: Partial<Item>) {
    const idx = this.rows.findIndex((r) => r.id === id);
    if (idx < 0) throw new ApiError(404, "Обращение не найдено.");
    const next = { ...this.rows[idx], ...changes };
    if (changes.department || changes.sentiment) next.confidence = 1;
    this.rows[idx] = next;
    this.save();
    return toApiItem(next);
  }
  async remove(id: string) {
    this.rows = this.rows.filter((r) => r.id !== id);
    this.save();
  }
  async clusters(f: UiFilters) {
    const all = this.clusterList(this.filter(f));
    return { clusters: all, hot: this.clusterList(this.filter({ ...f, days: 1 })).slice(0, 5) };
  }
  async assign(cid: string, department: string, status = "Передано") {
    let updated = 0;
    this.rows = this.rows.map((r) => {
      if (clusterId(r) !== cid) return r;
      updated++;
      const done = r.status === "Решено" || r.status === "Закрыто";
      return { ...r, department, status: done ? r.status : (status as Item["status"]) };
    });
    this.save();
    return { updated };
  }
  async ask(question: string): Promise<AskResult> {
    const q = question.toLowerCase();
    const dep =
      departments.find((d) => q.includes(d.toLowerCase())) ??
      (/общежит|общаг|жатақхана/.test(q) ? "Общежития" : /расписан|экзамен|пар[аы]/.test(q) ? "Учебный процесс" : /wi-?fi|портал|кабинет/.test(q) ? "IT и цифровые сервисы" : /столов|еда|буфет/.test(q) ? "Питание" : undefined);
    let rows = this.filter({ days: /недел/.test(q) ? 7 : 14, department: dep ?? "all", source: "all", sentiment: "all",
      priority: "all", status: "all", review: false, cluster_id: "", q: "", direct: "include" });
    if (/сроч|высок|критич/.test(q)) rows = rows.filter((r) => r.priority === "high");
    if (/негатив|жалоб/.test(q)) rows = rows.filter((r) => r.sentiment === "negative");
    if (/провер|модерац/.test(q)) rows = rows.filter((r) => r.confidence < REVIEW_THRESHOLD);
    const s = summarize(rows);
    const top = this.clusterList(rows)[0];
    return {
      answer: rows.length
        ? `В демо-выборке ${rows.length} обращений${dep ? ` по подразделению «${dep}»` : ""}. Высокий приоритет у ${s.high}, решено ${s.resolved}.${top ? ` Главная группа — «${top.title}»: ${top.count} обращений.` : ""} Подключите сервер, чтобы отвечала языковая модель.`
        : "По этому запросу обращений нет.",
      item_ids: rows.slice(0, 5).map((r) => r.id),
      items: rows.slice(0, 5).map(toApiItem),
      found: rows.length,
      mode: "local",
      filters: { department: dep },
    };
  }
  async digest(): Promise<Digest> {
    const ov = await this.overview({ days: 1, department: "all", source: "all", sentiment: "all", priority: "all",
      status: "all", review: false, cluster_id: "", q: "", direct: "include" });
    const deps = ov.departments.filter((d) => d.total);
    return {
      days: 1, llm: false,
      summary: deps.map((d) => `${d.name}: ${d.total} обращ., негатив ${d.negative}, срочных ${d.high}`).join("\n") || "За день обращений нет.",
      departments: deps.map((d) => ({ department: d.name, total: d.total, negative: d.negative, high: d.high, resolved: d.resolved, top_problems: [] })),
    };
  }
  async importFile(file: File) {
    if (file.size > 2_000_000) throw new ApiError(400, "Максимальный размер файла — 2 МБ.");
    const result = importCsv(await file.text(), this.rows);
    // Ключевые слова из справочника (страница «Источники») помогают выбрать отдел для новых строк.
    const custom = loadTaxonomy();
    for (const it of result.items) {
      if (it.department !== "Прочее") continue;
      const t = it.text.toLowerCase();
      const hit = Object.entries(custom).find(([, v]) => v.keywords.some((k) => k && t.includes(k.toLowerCase())));
      if (hit) {
        it.department = hit[0];
        it.explanation = `Подразделение выбрано по словам из справочника: ${hit[1].keywords.filter((k) => t.includes(k.toLowerCase())).join(", ")}.`;
      }
    }
    this.rows = [...result.items, ...this.rows];
    this.save();
    return { added: result.items.length, duplicate: result.skipped };
  }
  async download(kind: "csv" | "xlsx", f: UiFilters) {
    if (kind === "xlsx") throw new ApiError(400, "Выгрузка XLSX доступна при работе с сервером.");
    await saveBlob(new Blob([csvExport(this.filter(f))], { type: "text/csv;charset=utf-8" }), "unitou.csv");
  }
  async sources() {
    const names = [...new Set(this.rows.map((r) => r.source))];
    return {
      sources: [],
      other: names.map((name) => ({ name, type: "demo", items: this.rows.filter((r) => r.source === name).length })),
      log: [],
    };
  }
  async runSource(): Promise<never> {
    throw new ApiError(400, "Сбор из источников работает только на сервере.");
  }
  async runAll(): Promise<never> {
    throw new ApiError(400, "Сбор из источников работает только на сервере.");
  }
  async addSource(): Promise<never> {
    throw new ApiError(400, "Источники добавляются на сервере.");
  }
  async updateSource(): Promise<never> {
    throw new ApiError(400, "Источники настраиваются на сервере.");
  }
  async operations(f: UiFilters): Promise<Operations> {
    const open = this.filter({ ...f, days: 0, status: "open", review: false, stale: false, overdue: false }).map(toApiItem);
    const overdue = open.filter((i) => i.overdue).sort((a, b) => (a.hours_left ?? 0) - (b.hours_left ?? 0));
    const soon = open.filter((i) => i.due_soon).sort((a, b) => (a.hours_left ?? 0) - (b.hours_left ?? 0));
    const deps = new Map<string, { name: string; open: number; new: number; overdue: number; review: number }>();
    for (const i of open) {
      const d = deps.get(i.department) ?? { name: i.department, open: 0, new: 0, overdue: 0, review: 0 };
      d.open += 1;
      d.new += i.status === "Новое" ? 1 : 0;
      d.overdue += i.overdue ? 1 : 0;
      d.review += i.needs_review ? 1 : 0;
      deps.set(i.department, d);
    }
    return {
      sla_hours: { ...SLA_HOURS },
      counts: {
        open: open.length,
        new: open.filter((i) => i.status === "Новое").length,
        review: open.filter((i) => i.needs_review).length,
        overdue: overdue.length,
        due_soon: soon.length,
      },
      sla_met_share: null,
      resolved_in_period: this.filter({ ...f, status: "done" }).length,
      departments: [...deps.values()].sort((a, b) => b.overdue - a.overdue || b.open - a.open),
      overdue: overdue.slice(0, 10),
      due_soon: soon.slice(0, 10),
    };
  }
  async places(f: UiFilters): Promise<Places> {
    const rows = this.filter(f).filter((r) => r.location && r.location !== "Университет");
    const deps = new Map<string, number>();
    for (const r of rows) deps.set(r.department, (deps.get(r.department) ?? 0) + 1);
    const columns = [...deps.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([d]) => d);
    const groups = new Map<string, Item[]>();
    for (const r of rows) groups.set(r.location, [...(groups.get(r.location) ?? []), r]);
    const places: Place[] = [...groups.entries()].map(([name, items]) => {
      const neg = items.filter((r) => r.sentiment === "negative").length;
      const cells: Record<string, number> = {};
      for (const c of columns) cells[c] = items.filter((r) => r.department === c).length;
      const top = [...columns].sort((a, b) => cells[b] - cells[a])[0] ?? items[0].department;
      return {
        name,
        kind: /общежити|корпус|кампус/i.test(name) ? "district" : "address",
        total: items.length,
        negative: neg,
        negative_share: Math.round((100 * neg) / items.length),
        high: items.filter((r) => r.priority === "high" && r.status !== "Решено" && r.status !== "Закрыто").length,
        open: items.filter((r) => r.status !== "Решено" && r.status !== "Закрыто").length,
        top_department: top,
        cells,
      };
    });
    places.sort((a, b) => b.total - a.total || b.negative - a.negative);
    return { columns, places: places.slice(0, 30), districts: places.filter((p) => p.kind === "district"), without_place: this.filter(f).length - rows.length };
  }
  async alerts(): Promise<Alerts> {
    const day = this.rows.filter((r) => Date.parse(r.date) > DEMO_NOW - DAY && r.sentiment === "negative");
    const week = this.rows.filter((r) => Date.parse(r.date) <= DEMO_NOW - DAY && Date.parse(r.date) > DEMO_NOW - 8 * DAY && r.sentiment === "negative");
    const spikes = [...new Set(day.map((r) => r.department))]
      .map((dep) => {
        const recent = day.filter((r) => r.department === dep);
        const avg = week.filter((r) => r.department === dep).length / 7;
        return {
          department: dep,
          last_24h: recent.length,
          daily_avg: Math.round(avg * 10) / 10,
          ratio: Math.round((recent.length / Math.max(avg, 0.5)) * 10) / 10,
          places: [...new Set(recent.map((r) => r.location))].slice(0, 3),
          problems: [...new Set(recent.map((r) => r.cluster))].slice(0, 3),
          keywords: [],
        };
      })
      .filter((s) => s.last_24h >= 3 && s.ratio >= 2)
      .sort((a, b) => b.ratio - a.ratio);
    const critical = this.rows
      .filter((r) => r.priority === "high" && r.status === "Новое" && Date.parse(r.date) > DEMO_NOW - DAY)
      .slice(0, 10)
      .map(toApiItem);
    return { spikes, critical, telegram: false };
  }
  async replyDraft(id: string) {
    const row = this.rows.find((r) => r.id === id);
    if (!row) throw new ApiError(404, "Обращение не найдено.");
    const text: Record<string, string> = {
      Новое: "Здравствуйте! Ваше обращение получено. Мы передадим его в профильное подразделение.",
      Передано: `Здравствуйте! Ваше обращение передано в подразделение «${row.department}». Мы сообщим о результате.`,
      "В работе": `Здравствуйте! Подразделение «${row.department}» уже занимается вашим вопросом.`,
      Решено: "Здравствуйте! По вашему обращению приняты меры. Спасибо, что сообщили.",
      Закрыто: "Здравствуйте! Работа по вашему обращению завершена. Спасибо, что сообщили.",
    };
    return { text: text[row.status] ?? text["Новое"], by: "template", channel: "telegram" };
  }
  async sendReply(id: string, text: string) {
    const list = this.replies.get(id) ?? [];
    list.unshift({ username: localUser.username, text, channel: "telegram", status: "demo", error: null, at: new Date().toISOString() });
    this.replies.set(id, list);
    return { status: "demo", error: null };
  }
  async testAlerts(): Promise<never> {
    throw new ApiError(400, "Оповещения работают только на сервере.");
  }
  async sentiment(f: UiFilters): Promise<SentimentDashboard> {
    const rows = this.filter(f);
    const prev = f.days > 0 ? this.filter(f, f.days) : [];
    const byDay = new Map<string, { total: number; negative: number; positive: number }>();
    for (const r of rows) {
      const d = r.date.slice(0, 10);
      const v = byDay.get(d) ?? { total: 0, negative: 0, positive: 0 };
      v.total += 1;
      if (r.sentiment === "negative") v.negative += 1;
      if (r.sentiment === "positive") v.positive += 1;
      byDay.set(d, v);
    }
    const deps = [...new Set([...rows, ...prev].map((r) => r.department))].map((department) => {
      const a = rows.filter((r) => r.department === department);
      const b = prev.filter((r) => r.department === department);
      return {
        department,
        total: a.length,
        prev_total: b.length,
        negative: a.filter((r) => r.sentiment === "negative").length,
        prev_negative: b.filter((r) => r.sentiment === "negative").length,
        mood: a.length ? summarize(a).mood : null,
        prev_mood: b.length ? summarize(b).mood : null,
      };
    });
    deps.sort((x, y) => y.negative - y.prev_negative - (x.negative - x.prev_negative));
    const stop = new Set("когда очень опять снова почему только нужно можно будет этого этой было были который которые после через возле около уже просим просят проверить работают работает появятся получается вечером утром неделю сильный части качество давно долго".split(" "));
    const words = new Map<string, number>();
    for (const r of rows.filter((x) => x.sentiment === "negative")) {
      for (const w of new Set(r.text.toLowerCase().match(/[а-яёәғқңөұүһі]{5,}/g) ?? [])) if (!stop.has(w)) words.set(w, (words.get(w) ?? 0) + 1);
    }
    const topics = new Map<string, number>();
    for (const r of rows.filter((x) => x.sentiment === "negative")) topics.set(r.cluster, (topics.get(r.cluster) ?? 0) + 1);
    return {
      days: [...byDay.entries()].sort().map(([date, v]) => ({ date, ...v, mood: v.total ? Math.round((100 * (v.positive - v.negative)) / v.total) : 0 })),
      now: summarize(rows),
      prev: prev.length ? summarize(prev) : null,
      departments: deps,
      words: [...words.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([word, count]) => ({ word, count })),
      topics: [...topics.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([name, count]) => ({ name, count })),
      spikes: (await this.alerts()).spikes,
    };
  }
  async taxonomy(): Promise<{ departments: TaxonomyDepartment[] }> {
    const custom = loadTaxonomy();
    return {
      departments: departments.map((name) => ({
        name,
        topics: [...new Set(this.rows.filter((r) => r.department === name).map((r) => r.cluster.toLowerCase()))].slice(0, 6),
        keywords: [],
        custom_keywords: custom[name]?.keywords ?? [],
        custom_topics: custom[name]?.topics ?? [],
        responsible: custom[name]?.responsible ?? "",
      })),
    };
  }
  async updateTaxonomy(name: string, data: { keywords: string[]; topics: string[]; responsible: string }) {
    const custom = loadTaxonomy();
    custom[name] = data;
    try {
      safeStorage()?.setItem(TAXONOMY_KEY, JSON.stringify(custom));
    } catch {
      /* хранилище недоступно — справочник действует до закрытия страницы */
    }
    memoryTaxonomy = custom;
    return data;
  }
  async aiSettings(): Promise<AiSettings> {
    return { enabled: false, source: "none", keys: 0, hint: null, models: [], get_key_url: "https://aistudio.google.com/apikey" };
  }
  async saveAiKey(): Promise<never> {
    throw new ApiError(400, "ИИ подключается только при работе с сервером.");
  }
  async removeAiKey(): Promise<never> {
    throw new ApiError(400, "ИИ подключается только при работе с сервером.");
  }
  async checkAiKeys(): Promise<never> {
    throw new ApiError(400, "ИИ подключается только при работе с сервером.");
  }
  async testAi(): Promise<never> {
    throw new ApiError(400, "ИИ подключается только при работе с сервером.");
  }
  async relabelAi(): Promise<never> {
    throw new ApiError(400, "ИИ подключается только при работе с сервером.");
  }
  async reportDocx(period: "day" | "week") {
    const days = period === "day" ? 1 : 7;
    const f = { ...defaultUiFiltersLocal, days };
    const rows = this.filter(f);
    const s = summarize(rows);
    const ops = await this.operations(f);
    const alerts = await this.alerts();
    const deps = departments
      .map((name) => {
        const sub = rows.filter((r) => r.department === name);
        const top = [...new Set(sub.filter((r) => r.sentiment === "negative").map((r) => r.cluster))][0];
        return [name, String(sub.length), String(sub.filter((r) => r.sentiment === "negative").length),
          String(sub.filter((r) => r.priority === "high").length),
          String(sub.filter((r) => r.status === "Решено" || r.status === "Закрыто").length), top ?? "—"];
      })
      .filter((r) => r[1] !== "0");
    const blocks: DocBlock[] = [
      { kind: "title", text: "UniTOU, Торайгыров университет" },
      { kind: "p", text: `Отчёт по обращениям студентов ${days === 1 ? "за сутки" : "за неделю"} (демо-данные). Сформирован ${new Date().toLocaleString("ru-RU")}.`, small: true },
      { kind: "heading", text: "Главное" },
      { kind: "bullet", text: `Обращений: ${s.total}, из них жалоб ${s.negative}, благодарностей ${s.positive}.` },
      { kind: "bullet", text: `Настроение студентов: ${s.mood > 0 ? "+" : ""}${s.mood} (доля благодарностей минус доля жалоб).` },
      { kind: "bullet", text: `Срочных: ${s.high} (${s.high_share}%). Решено: ${s.resolved} (${s.resolved_share}%).` },
      { kind: "bullet", text: `В работе сейчас: ${ops.counts.open}, просрочено: ${ops.counts.overdue}, на ручной проверке: ${ops.counts.review}.` },
      ...alerts.spikes.map((sp): DocBlock => ({ kind: "bullet", text: `Всплеск жалоб: ${sp.department} — ${sp.last_24h} за сутки, в ${sp.ratio} раза больше обычного.` })),
      { kind: "heading", text: "По подразделениям" },
      { kind: "table", rows: [["Подразделение", "Обращений", "Жалоб", "Срочных", "Решено", "Главная проблема"], ...deps] },
      ...(ops.overdue.length ? [{ kind: "heading", text: "Просроченные обращения" } as DocBlock] : []),
      ...ops.overdue.map((i): DocBlock => ({ kind: "bullet", text: `${i.id}, ${i.department}, ${i.problem ?? ""}${i.location ? ", " + i.location : ""}, просрочено на ${Math.abs(Math.round(i.hours_left ?? 0))} ч` })),
      { kind: "p", text: "Решения системы носят рекомендательный характер. Тексты личных обращений и персональные данные в отчёт не включаются.", small: true },
    ];
    await saveBlob(buildDocx(blocks), period === "day" ? "unitou-otchet-den.docx" : "unitou-otchet-nedelya.docx");
  }
}

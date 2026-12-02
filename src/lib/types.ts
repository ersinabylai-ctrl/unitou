// Типы ответов сервера (server/app/api.py).
import type { Priority, Sentiment, Status } from "./data";

export type Role = "admin" | "analyst" | "department" | "viewer" | "teacher";

export interface User {
  username: string;
  role: Role;
  role_label: string;
  department: string | null;
  full_name: string | null;
  can_edit: boolean;
  can_read_direct: boolean;
}

export interface ApiItem {
  id: string;
  source_id: string;
  source_type: string;
  source_name: string;
  url: string | null;
  text: string;
  published_at: string;
  language: "RU" | "KZ";
  location: string | null;
  object: string | null;
  reactions: number;
  is_direct: boolean;
  department: string;
  topic: string | null;
  problem: string | null;
  appeal_type: string;
  sentiment: Sentiment;
  sentiment_score: number;
  confidence: number;
  explanation: string | null;
  classified_by: string | null;
  priority: Priority;
  priority_score: number;
  priority_reasons: string[];
  status: Status;
  cluster_id: string | null;
  cluster_title?: string | null;
  needs_review: boolean;
  transferred_at: string | null;
  resolved_at: string | null;
  sla_hours?: number;
  due_at?: string;
  hours_left?: number | null;
  overdue?: boolean;
  due_soon?: boolean;
}

export interface HistoryEntry {
  username: string;
  field: string;
  old_value: string | null;
  new_value: string | null;
  at: string;
}

export interface ItemDetail extends ApiItem {
  cluster: { id: string; title: string; priority: Priority; status: Status } | null;
  history: HistoryEntry[];
  replies?: { username: string; text: string; channel: string | null; status: string; error: string | null; at: string }[];
  reply_channel?: string | null;
}

export interface Operations {
  sla_hours: Record<Priority, number>;
  counts: { open: number; new: number; review: number; overdue: number; due_soon: number };
  sla_met_share: number | null;
  resolved_in_period: number;
  departments: { name: string; open: number; new: number; overdue: number; review: number }[];
  overdue: ApiItem[];
  due_soon: ApiItem[];
}

export interface Place {
  name: string;
  kind: "district" | "address";
  total: number;
  negative: number;
  negative_share: number;
  high: number;
  open: number;
  top_department: string;
  cells: Record<string, number>;
}

export interface Places {
  columns: string[];
  places: Place[];
  districts: Place[];
  without_place: number;
}

export interface Spike {
  department: string;
  last_24h: number;
  daily_avg: number;
  ratio: number;
  places: string[];
  problems: string[];
  keywords: string[];
}

export interface Alerts {
  spikes: Spike[];
  critical: ApiItem[];
  telegram: boolean;
}

export interface Stats {
  total: number;
  negative: number;
  neutral: number;
  positive: number;
  mood: number;
  high: number;
  high_share: number;
  resolved: number;
  resolved_share: number;
  review: number;
  review_share: number;
  direct: number;
  direct_share: number;
  avg_transfer_hours: number | null;
  avg_resolve_hours: number | null;
  prev_total?: number;
  growth?: number | null;
  prev_mood?: number | null;
}

export interface DepartmentStats extends Stats {
  name: string;
  rating: number | null;
}

export interface Cluster {
  id: string;
  title: string;
  summary: string | null;
  department: string;
  location: string | null;
  priority: Priority;
  priority_score: number;
  priority_reasons: string[];
  status: Status;
  count: number;
  negative: number;
  sources: string[];
  resolved: number;
  last_24h: number;
  growth_24h: number;
  first_at: string;
  last_at: string;
  links: string[];
}

export interface Overview {
  stats: Stats;
  by_day: { date: string; total: number; negative: number; positive: number }[];
  by_source: { name: string; total: number }[];
  by_location: { name: string; total: number; negative: number }[];
  departments: DepartmentStats[];
  top_clusters: Cluster[];
  hot: Cluster[];
  todo?: { urgent_new: number; review: number; stale: number; stale_days: number; overdue?: number };
  last_collected?: string | null;
  llm: boolean;
}

export interface Meta {
  departments: { name: string; topics: string[] }[];
  statuses: Status[];
  sentiments: Sentiment[];
  priorities: Priority[];
  sources: { id: string; name: string; type: string }[];
  review_threshold: number;
  llm: boolean;
}

export interface Source {
  id: string;
  type: string;
  name: string;
  url: string | null;
  enabled: number;
  last_run: string | null;
  last_status: string | null;
  last_error: string | null;
  items: number;
  config?: Record<string, unknown>;
  requires?: string | null;
  configured?: boolean;
}

export interface CollectionLog {
  id: number;
  source_id: string;
  started_at: string;
  finished_at: string | null;
  fetched: number;
  added: number;
  duplicates: number;
  spam: number;
  error: string | null;
}

export interface AskResult {
  answer: string;
  item_ids: string[];
  items: ApiItem[];
  found: number;
  mode: string;
  filters: Record<string, unknown>;
}

export interface Digest {
  days: number;
  summary: string;
  llm: boolean;
  departments: {
    department: string;
    total: number;
    negative: number;
    high: number;
    resolved: number;
    top_problems: { title: string; count: number; priority: Priority; location: string | null }[];
  }[];
}

export interface Health {
  ok: boolean;
  llm: boolean;
  model: string | null;
  collect_enabled: boolean;
  direct_bot: boolean;
  items: number;
  demo_logins?: { login: string; password: string; role: string }[];
}

export interface UiFilters {
  days: number;
  department: string;
  source: string;
  sentiment: string;
  priority: string;
  status: string;
  review: boolean;
  cluster_id: string;
  q: string;
  direct: "include" | "only" | "exclude";
  stale?: boolean;
  overdue?: boolean;
  location?: string;
}

export const defaultUiFilters: UiFilters = {
  days: 14,
  department: "all",
  source: "all",
  sentiment: "all",
  priority: "all",
  status: "all",
  review: false,
  cluster_id: "",
  q: "",
  direct: "include",
  stale: false,
  overdue: false,
  location: "",
};

export interface SentimentDashboard {
  days: { date: string; total: number; negative: number; positive: number; mood: number }[];
  now: Stats;
  prev: Stats | null;
  departments: { department: string; total: number; prev_total: number; negative: number; prev_negative: number; mood: number | null; prev_mood: number | null }[];
  words: { word: string; count: number }[];
  topics: { name: string; count: number }[];
  spikes: Spike[];
}

export interface SourcesSummary {
  total: number;
  direct: number;
  direct_share: number;
  active: number;
  runs_24h: number;
  added_24h: number;
  errors_24h: number;
  spam_24h: number;
  interval_minutes: number;
}

export interface TaxonomyDepartment {
  name: string;
  topics: string[];
  keywords: string[];
  custom_keywords: string[];
  custom_topics: string[];
  responsible: string;
}

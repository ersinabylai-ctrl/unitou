// Локальный демо-движок: работает в браузере, когда сервер недоступен.
// Основной режим — сервер (src/lib/api.ts); этот файл сохраняет офлайн-демо и тесты.
export const departments = [
  "Учебный процесс",
  "Офис регистратора",
  "Общежития",
  "Питание",
  "IT и цифровые сервисы",
  "Стипендии и оплата",
  "Библиотека",
  "Студенческая жизнь",
  "Корпуса и инфраструктура",
  "Здоровье и безопасность",
  "Карьера и практика",
  "Иностранные студенты",
  "Прочее",
] as const;
export const statuses = [
  "Новое",
  "Передано",
  "В работе",
  "Решено",
  "Закрыто",
] as const;
export type Status = (typeof statuses)[number];
export type Sentiment = "negative" | "neutral" | "positive";
export type Priority = "high" | "medium" | "low";
export interface Item {
  id: string;
  text: string;
  source: string;
  date: string;
  department: string;
  location: string;
  sentiment: Sentiment;
  priority: Priority;
  status: Status;
  confidence: number;
  cluster: string;
  language: "RU" | "KZ";
  explanation: string;
  url?: string;
  direct?: boolean;
}
export interface Filters {
  query: string;
  days: number;
  department: string;
  source: string;
  sentiment: string;
  priority: string;
  status: string;
  review: boolean;
  clusterKey: string;
}
export const defaultFilters: Filters = {
  query: "",
  days: 14,
  department: "all",
  source: "all",
  sentiment: "all",
  priority: "all",
  status: "all",
  review: false,
  clusterKey: "",
};
export const DEMO_TODAY = "2026-10-28";
export const REVIEW_THRESHOLD = 0.6;
export const sentimentLabels = {
  negative: "Негативная",
  neutral: "Нейтральная",
  positive: "Позитивная",
};
export const priorityLabels = {
  high: "Высокий",
  medium: "Средний",
  low: "Низкий",
};
const KZ_LETTERS = /[әғқңөұүһі]/i;
export function detectLanguage(text: string): "RU" | "KZ" {
  return KZ_LETTERS.test(text) ? "KZ" : "RU";
}
export const templates = [
  {
    title: "Нет горячей воды в кампусе",
    department: "Общежития",
    location: "Кампус № 2",
    text: "В кампусе № 2 вторую неделю нет горячей воды в душевых. Просим проверить.",
    kz: "№2 кампуста екі апта бойы ыстық су жоқ. Тексеруді сұраймыз.",
    priority: "high",
  },
  {
    title: "Накладки в расписании",
    department: "Учебный процесс",
    location: "Корпус на Чокина, 139",
    text: "В расписании опять две пары подряд в разных корпусах — на Ломова и на Чокина. Не успеваем доехать.",
    kz: "Кестеде екі сабақ бір уақытта әртүрлі ғимаратта. Үлгермейміз.",
    priority: "medium",
  },
  {
    title: "Не работает Wi-Fi",
    department: "IT и цифровые сервисы",
    location: "Корпус А",
    text: "В корпусе А не работает Wi-Fi, на паре не можем открыть задания в портале.",
    kz: "А корпусында Wi-Fi істемейді, порталдағы тапсырманы аша алмаймыз.",
    priority: "high",
  },
  {
    title: "Очереди в столовой",
    department: "Питание",
    location: "Столовая",
    text: "В столовой на большой перемене не хватает мест, очередь на 20 минут, не успеваем пообедать.",
    kz: "Асханада үзілісте ұзын кезек, түскі асқа үлгермейміз.",
    priority: "medium",
  },
  {
    title: "Задержка стипендии",
    department: "Стипендии и оплата",
    location: "Университет",
    text: "Почему в этом месяце задерживают стипендию? Подскажите сроки.",
    kz: "Неге осы айда шәкіртақы кешігіп жатыр? Мерзімін айтыңызшы.",
    priority: "medium",
  },
  {
    title: "Холодно в аудиториях",
    department: "Корпуса и инфраструктура",
    location: "Корпус на Чокина, 139",
    text: "В корпусе на Чокина, 139 в аудиториях очень холодно, сидим на лекциях в куртках.",
    kz: "Шөкин, 139 ғимаратындағы аудиторияларда өте суық, күртешемен отырамыз.",
    priority: "high",
  },
  {
    title: "Новый читальный зал",
    department: "Библиотека",
    location: "Библиотека",
    text: "Спасибо библиотеке Бейсембаева за новый читальный зал! Тихо и есть розетки у каждого стола.",
    kz: "Кітапханадағы жаңа оқу залы үшін рақмет!",
    priority: "low",
  },
  {
    title: "Место практики",
    department: "Карьера и практика",
    location: "Университет",
    text: "Через месяц практика, а место нам так и не распределили. Кто этим занимается?",
    kz: "Бір айдан кейін тәжірибе, ал орын әлі белгісіз.",
    priority: "medium",
  },
] as const;
// Entirely synthetic fixtures. Campus places provide context, not evidence of incidents.
export function createSeed(): Item[] {
  return Array.from({ length: 168 }, (_, i): Item => {
    const t = templates[(i * 5 + Math.floor(i / 9)) % templates.length];
    const day = 15 + Math.floor(14 * Math.pow(i / 168, 0.72));
    const kz = i % 5 === 0;
    const sentiment: Sentiment =
      t.title === "Новый читальный зал"
        ? "positive"
        : i % 7 === 0
          ? "positive"
          : i % 4 === 0
            ? "neutral"
            : "negative";
    const text =
      sentiment === "positive" && t.title !== "Новый читальный зал"
        ? `Спасибо за внимание к теме «${t.title.toLowerCase()}». Стало лучше.`
        : kz
          ? t.kz
          : t.text;
    return {
      id: `TOU-${String(1001 + i)}`,
      text,
      source: ["Telegram студентов", "Форма обратной связи", "Чат факультета"][i % 3],
      date: `2026-10-${day}T${String(8 + (i % 12)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00+05:00`,
      department: t.department,
      location: t.location,
      sentiment,
      priority: sentiment === "positive" ? "low" : t.priority,
      status: statuses[i % 5],
      confidence: i % 13 === 0 ? 0.52 : 0.78 + (i % 20) / 100,
      cluster: t.title,
      // Язык определяется по самому тексту: «спасибо…» в KZ-строках написано по-русски.
      language: detectLanguage(text),
      explanation: `Демонстрационная разметка. Тема «${t.title.toLowerCase()}» относится к службе «${t.department}». Результат не получен от языковой модели.`,
    };
  }).reverse();
}
export function filterItems(items: Item[], f: Filters): Item[] {
  const from =
    new Date(`${DEMO_TODAY}T00:00:00+05:00`).getTime() -
    (f.days - 1) * 86400000;
  const to = new Date(`${DEMO_TODAY}T23:59:59.999+05:00`).getTime();
  return items.filter(
    (i) =>
      (f.days === 0 ||
        (Date.parse(i.date) >= from && Date.parse(i.date) <= to)) &&
      (!f.review || i.confidence < REVIEW_THRESHOLD) &&
      (!f.clusterKey || `${i.cluster}\u0000${i.location}` === f.clusterKey) &&
      (!f.query ||
        `${i.text} ${i.id} ${i.location} ${i.cluster}`
          .toLocaleLowerCase()
          .includes(f.query.toLocaleLowerCase())) &&
      (
        ["department", "source", "sentiment", "priority", "status"] as const
      ).every(
        (k) =>
          f[k] === "all" ||
          i[k] === f[k] ||
          (k === "status" &&
            f[k] === "done" &&
            ["Решено", "Закрыто"].includes(i.status)),
      ),
  );
}
export function statistics(items: Item[]) {
  const total = items.length,
    negative = items.filter((i) => i.sentiment === "negative").length,
    positive = items.filter((i) => i.sentiment === "positive").length,
    resolved = items.filter((i) =>
      ["Решено", "Закрыто"].includes(i.status),
    ).length;
  return {
    total,
    negative,
    positive,
    neutral: total - negative - positive,
    resolved,
    high: items.filter((i) => i.priority === "high").length,
    review: items.filter((i) => i.confidence < REVIEW_THRESHOLD).length,
    mood: total ? Math.round(((positive - negative) / total) * 100) : 0,
  };
}
export function clusters(items: Item[]) {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = `${item.cluster}\u0000${item.location}`;
    groups.set(key, [...(groups.get(key) || []), item]);
  }
  return [...groups.entries()]
    .map(([key, rows]) => ({
      key,
      title: rows[0].cluster,
      location: rows[0].location,
      department: rows[0].department,
      rows,
      priority: rows.some((r) => r.priority === "high")
        ? "high"
        : rows.some((r) => r.priority === "medium")
          ? "medium"
          : "low",
    }))
    .sort(
      (a, b) =>
        ({ high: 3, medium: 2, low: 1 })[b.priority as Priority] -
          { high: 3, medium: 2, low: 1 }[a.priority as Priority] ||
        b.rows.length - a.rows.length,
    );
}
export function isItem(v: unknown): v is Item {
  if (!v || typeof v !== "object") return false;
  const i = v as Item;
  return (
    [
      "id",
      "text",
      "source",
      "date",
      "department",
      "location",
      "cluster",
      "explanation",
    ].every((k) => typeof i[k as keyof Item] === "string") &&
    Number.isFinite(Date.parse(i.date)) &&
    departments.includes(i.department as (typeof departments)[number]) &&
    statuses.includes(i.status) &&
    ["negative", "neutral", "positive"].includes(i.sentiment) &&
    ["high", "medium", "low"].includes(i.priority) &&
    Number.isFinite(i.confidence) &&
    i.confidence >= 0 &&
    i.confidence <= 1 &&
    ["RU", "KZ"].includes(i.language) &&
    (!i.url || (typeof i.url === "string" && /^https?:\/\//i.test(i.url)))
  );
}
// Все поля записи — чтобы экспорт → импорт ничего не терял.
export const csvColumns = [
  "id",
  "text",
  "source",
  "date",
  "department",
  "location",
  "sentiment",
  "priority",
  "status",
  "cluster",
  "confidence",
  "language",
  "explanation",
  "url",
] as const;
const FORMULA_START = /^[\s]*[=+@-]/;
export function csvExport(items: Item[]) {
  const cell = (v: unknown) => {
    let s = String(v ?? "");
    if (FORMULA_START.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return (
    "﻿" +
    [
      [...csvColumns],
      ...items.map((i) => csvColumns.map((c) => i[c as keyof Item])),
    ]
      .map((row) => row.map(cell).join(","))
      .join("\r\n")
  );
}
// Снимает защиту от формул, которую добавил csvExport.
export function unescapeCell(value: string) {
  return value.startsWith("'") && FORMULA_START.test(value.slice(1))
    ? value.slice(1)
    : value;
}
export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    value = "",
    quoted = false;
  input = input.replace(/^﻿/, "");
  for (let n = 0; n < input.length; n++) {
    const ch = input[n];
    if (ch === '"') {
      if (quoted && input[n + 1] === '"') {
        value += '"';
        n++;
      } else quoted = !quoted;
    } else if (ch === "," && !quoted) {
      row.push(value);
      value = "";
    } else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && input[n + 1] === "\n") n++;
      row.push(value);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      value = "";
    } else value += ch;
  }
  if (quoted) throw new Error("Незакрытая кавычка в CSV.");
  row.push(value);
  if (row.some(Boolean)) rows.push(row);
  return rows;
}
export function importCsv(
  input: string,
  existing: Item[],
): { items: Item[]; skipped: number } {
  const [headers, ...rows] = parseCsv(input);
  if (!headers || !["text", "source", "date"].every((k) => headers.includes(k)))
    throw new Error("Нужны колонки text, source, date. Скачайте пример файла.");
  if (rows.length > 5000)
    throw new Error("Не более 5000 строк за один импорт.");
  const known = new Set(existing.map((i) => `${i.source}|${i.date}|${i.text}`));
  const ids = new Set(existing.map((i) => i.id));
  const items: Item[] = [];
  let skipped = 0;
  rows.forEach((row, n) => {
    if (row.length !== headers.length)
      throw new Error(
        `Строка ${n + 2}: число колонок не совпадает с заголовком.`,
      );
    const r = Object.fromEntries(
      headers.map((h, i) => [h.trim(), unescapeCell(row[i]?.trim() ?? "")]),
    );
    if (!r.text || !r.source || !Number.isFinite(Date.parse(r.date)))
      throw new Error(`Строка ${n + 2}: проверьте текст, источник и дату.`);
    if (/direct|приват|личн/i.test(r.source))
      throw new Error(
        "Приватные сообщения нельзя импортировать в браузерную демоверсию.",
      );
    const key = `${r.source}|${r.date}|${r.text}`;
    if (known.has(key) || (r.id && ids.has(r.id))) {
      skipped++;
      return;
    }
    const id = r.id || `IMPORT-${crypto.randomUUID()}`;
    const confidence = r.confidence === "" || r.confidence === undefined ? 0 : Number(r.confidence);
    const hasLabels = Boolean(r.department && r.sentiment);
    const item: Item = {
      id,
      text: r.text,
      source: r.source,
      date: r.date,
      department: r.department || "Прочее",
      location: r.location || "Не указано",
      sentiment: (r.sentiment || "neutral") as Sentiment,
      priority: (r.priority || "low") as Priority,
      status: (r.status || "Новое") as Status,
      cluster: r.cluster || `Без группировки · ${id}`,
      confidence: Number.isFinite(confidence) ? confidence : 0,
      language: r.language === "KZ" || r.language === "RU" ? r.language : detectLanguage(r.text),
      explanation:
        r.explanation ||
        (hasLabels
          ? "Разметка из загруженного файла."
          : "Импортированная запись требует ручной проверки. Автоматический ИИ-анализ доступен на сервере."),
      ...(r.url ? { url: r.url } : {}),
    };
    if (!isItem(item))
      throw new Error(
        `Строка ${n + 2}: неизвестная категория, тональность, статус, приоритет или ссылка.`,
      );
    known.add(key);
    ids.add(id);
    items.push(item);
  });
  return { items, skipped };
}

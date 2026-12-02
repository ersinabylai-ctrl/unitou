import { describe, it, expect } from "vitest";
import {
  createSeed,
  filterItems,
  defaultFilters,
  statistics,
  clusters,
  csvExport,
  importCsv,
  isItem,
  parseCsv,
  unescapeCell,
} from "./data";
import { LocalBackend, filtersToQuery, toApiItem } from "./api";
import { defaultUiFilters } from "./types";

describe("data pipeline", () => {
  it("has valid fixtures and unique identifiers", () => {
    const items = createSeed();
    expect(items.every(isItem)).toBe(true);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
  });
  it("labels language by the actual text", () => {
    for (const item of createSeed()) {
      const hasKz = /[әғқңөұүһі]/i.test(item.text);
      expect(item.language).toBe(hasKz ? "KZ" : "RU");
    }
  });
  it("combines date and department filters", () => {
    const result = filterItems(createSeed(), {
      ...defaultFilters,
      days: 1,
      department: "Общежития",
    });
    expect(result.length).toBeGreaterThan(0);
    expect(
      result.every(
        (i) => i.department === "Общежития" && i.date.startsWith("2026-10-28"),
      ),
    ).toBe(true);
  });
  it("handles empty metrics without NaN", () =>
    expect(statistics([])).toEqual({
      total: 0,
      negative: 0,
      positive: 0,
      neutral: 0,
      resolved: 0,
      high: 0,
      review: 0,
      mood: 0,
    }));
  it("drills into the exact resolved and moderation counts", () => {
    const data = createSeed();
    expect(
      filterItems(data, { ...defaultFilters, status: "done" }).length,
    ).toBe(statistics(data).resolved);
    expect(filterItems(data, { ...defaultFilters, review: true }).length).toBe(
      statistics(data).review,
    );
  });
  it("does not merge incidents in different locations", () => {
    const [a] = createSeed();
    expect(
      clusters([a, { ...a, id: "other", location: "Другая улица" }]),
    ).toHaveLength(2);
  });
  it("imports exported data and skips a second import", () => {
    const source = createSeed().slice(0, 4);
    const result = importCsv(csvExport(source), []);
    expect(result.items).toHaveLength(4);
    expect(importCsv(csvExport(source), result.items).skipped).toBe(4);
  });
  it("keeps every field on export → import", () => {
    const source = createSeed().slice(0, 6);
    const back = importCsv(csvExport(source), []).items;
    expect(back).toEqual(source);
  });
  it("restores values protected from formula injection", () => {
    const [item] = createSeed();
    const evil = { ...item, text: '=HYPERLINK("x")' };
    expect(csvExport([evil])).toContain("'=HYPERLINK");
    expect(importCsv(csvExport([evil]), []).items[0].text).toBe('=HYPERLINK("x")');
    expect(unescapeCell("'+7 701")).toBe("+7 701");
    expect(unescapeCell("'обычный")).toBe("'обычный");
  });
  it("parses quoted multiline cells", () =>
    expect(
      parseCsv('text,source\r\n"первая\nвторая, строка","те""ст"'),
    ).toEqual([
      ["text", "source"],
      ["первая\nвторая, строка", 'те"ст'],
    ]));
  it("rejects malformed and private imports", () => {
    expect(() =>
      importCsv("text,source,date\nhello,Direct,2026-10-28", []),
    ).toThrow("Приватные");
    expect(() => parseCsv('"broken')).toThrow();
    expect(() =>
      importCsv("text,source,date\nhello,Telegram,invalid", []),
    ).toThrow();
  });
});

describe("local backend (demo without server)", () => {
  it("serves overview with KPI and comparison to previous period", async () => {
    const b = new LocalBackend();
    const ov = await b.overview(defaultUiFilters);
    expect(ov.stats.total).toBeGreaterThan(100);
    expect(ov.by_day).toHaveLength(14);
    expect(ov.top_clusters.length).toBeLessThanOrEqual(5);
    expect(ov.departments.find((d) => d.name === "Общежития")!.total).toBeGreaterThan(0);
  });
  it("drill-down totals match KPI", async () => {
    const b = new LocalBackend();
    const ov = await b.overview(defaultUiFilters);
    const done = await b.items({ ...defaultUiFilters, status: "done" }, 0, 1);
    const high = await b.items({ ...defaultUiFilters, priority: "high" }, 0, 1);
    expect(done.total).toBe(ov.stats.resolved);
    expect(high.total).toBe(ov.stats.high);
  });
  it("assigns a whole problem to a department", async () => {
    const b = new LocalBackend();
    const { clusters: list } = await b.clusters(defaultUiFilters);
    const target = list[0];
    const r = await b.assign(target.id, "Питание");
    expect(r.updated).toBeGreaterThan(0);
    const after = await b.items({ ...defaultUiFilters, department: "Питание", days: 0 }, 0, 500);
    expect(after.total).toBeGreaterThanOrEqual(r.updated);
  });
  it("maps items and filters to API shape", () => {
    const api = toApiItem(createSeed()[0]);
    expect(api.cluster_id).toContain("\u0000");
    const q = filtersToQuery({ ...defaultUiFilters, department: "Общежития", review: true, q: "душ" });
    expect(q.get("department")).toBe("Общежития");
    expect(q.get("review")).toBe("1");
    expect(q.get("source")).toBeNull();
  });
});

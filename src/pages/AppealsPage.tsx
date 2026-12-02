import { t } from "../lib/i18n";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import type { Backend } from "../lib/api";
import type { UiFilters } from "../lib/types";
import ItemTable from "../components/ItemTable";
import { ErrorNote, Loading, useAsync } from "../components/ui";

const PAGE = 12;

export default function AppealsPage({
  backend,
  filters,
  version,
  setFilter,
  openItem,
}: {
  backend: Backend;
  filters: UiFilters;
  version: number;
  setFilter: <K extends keyof UiFilters>(key: K, value: UiFilters[K]) => void;
  openItem: (id: string) => void;
}) {
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState("date");
  const [query, setQuery] = useState(filters.q);
  useEffect(() => setPage(0), [filters, sort]);
  useEffect(() => setQuery(filters.q), [filters.q]);
  // Поиск с задержкой, чтобы не дёргать сервер на каждую букву.
  useEffect(() => {
    const t = setTimeout(() => query !== filters.q && setFilter("q", query), 350);
    return () => clearTimeout(t);
  }, [query, filters.q, setFilter]);
  const res = useAsync(() => backend.items(filters, page, PAGE, sort), [backend, filters, page, sort, version]);
  const total = res.data?.total ?? 0;
  return (
    <section className="panel">
      <div className="panel-heading wrap">
        <h2>
          {t("Обращения")} <span className="count-label">{total}</span>
        </h2>
        <div className="table-tools">
          <select aria-label={t("Сортировка")} value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="date">{t("Сначала новые")}</option>
            <option value="priority">{t("Сначала срочные")}</option>
            <option value="confidence">{t("Сначала сомнительные")}</option>
          </select>
          <label className="search-box">
            <Search size={16} />
            <input
              aria-label={t("Поиск обращений")}
              placeholder={t("Поиск по тексту, адресу или номеру…")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button aria-label={t("Очистить поиск")} onClick={() => setQuery("")}>
                <X size={14} />
              </button>
            )}
          </label>
        </div>
      </div>
      {res.error && <ErrorNote text={res.error} />}
      {res.data ? <ItemTable rows={res.data.items} onOpen={openItem} /> : <Loading />}
      <div className="pagination">
        <span>{total ? `${page * PAGE + 1}–${Math.min((page + 1) * PAGE, total)} из ${total}` : t("0 обращений")}</span>
        <div>
          <button className="icon-button" disabled={page === 0} aria-label={t("Предыдущая страница")} onClick={() => setPage((n) => n - 1)}>
            <ChevronLeft size={18} />
          </button>
          <span>{page + 1}</span>
          <button
            className="icon-button"
            disabled={(page + 1) * PAGE >= total}
            aria-label={t("Следующая страница")}
            onClick={() => setPage((n) => n + 1)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
    </section>
  );
}

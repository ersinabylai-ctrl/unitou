import { getLang, setLang, t, type Lang } from "./lib/i18n";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  Bell,
  Building2,
  ChevronRight,
  CircleHelp,
  Clock3,
  FileSpreadsheet,
  FileText,
  Filter,
  LayoutDashboard,
  ListFilter,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  Moon,
  Sun,
  Plus,
  Printer,
  Radio,
  ShieldCheck,
  KeyRound,
  Sparkles,
  Upload,
  X,
  DoorOpen,
  GraduationCap,
  Megaphone,
  Layers,
} from "lucide-react";
import {
  ApiError,
  clearToken,
  LocalBackend,
  localTeacher,
  localUser,
  savedToken,
  ServerBackend,
  serverAvailable,
  type Backend,
} from "./lib/api";
import { csvExport, createSeed } from "./lib/data";
import { defaultUiFilters, type Meta, type UiFilters, type User } from "./lib/types";
import { priorityLabels, sentimentLabels } from "./components/ui";
import Login from "./components/Login";
import ItemModal from "./components/ItemModal";
import OverviewPage from "./pages/OverviewPage";
import AppealsPage from "./pages/AppealsPage";
import "./extra.css";
import "./tou.css";
import StudentPortal from "./components/StudentPortal";
import TeacherPortal from "./components/TeacherPortal";
import AccountMenu from "./components/AccountMenu";
import AiKeyPanel from "./components/AiKeyPanel";
import { LocalPortal, ServerPortal, type PortalApi } from "./lib/portal";

const ProblemsPage = lazy(() => import("./pages/ProblemsPage"));
const DepartmentsPage = lazy(() => import("./pages/DepartmentsPage"));
const AssistantPage = lazy(() => import("./pages/AssistantPage"));
const SourcesPage = lazy(() => import("./pages/SourcesPage"));
const WorkPage = lazy(() => import("./pages/WorkPage"));
const PlacesPage = lazy(() => import("./pages/PlacesPage"));
const CampusPage = lazy(() => import("./pages/CampusPage"));
const PortalPage = lazy(() => import("./pages/PortalPage"));
const MapPage = lazy(() => import("./pages/MapPage"));
const FloorPlan = lazy(() => import("./components/FloorPlan"));
const MoodPage = lazy(() => import("./pages/MoodPage"));

type Page = "overview" | "portal" | "map" | "floors" | "appeals" | "problems" | "work" | "places" | "campus" | "mood" | "departments" | "assistant" | "sources";
const pages: { id: Page; label: string; icon: typeof Activity }[] = [
  { id: "overview", label: "Обзор университета", icon: LayoutDashboard },
  { id: "portal", label: "Студенческий портал", icon: Megaphone },
  { id: "appeals", label: "Обращения", icon: MessageSquare },
  { id: "problems", label: "Проблемы", icon: ListFilter },
  { id: "work", label: "Сроки и очередь", icon: Clock3 },
  { id: "floors", label: "Карта корпуса А", icon: Layers },
  { id: "campus", label: "Кампус и кабинеты", icon: DoorOpen },
  { id: "places", label: "Корпуса", icon: MapPin },
  { id: "mood", label: "Настроение", icon: Activity },
  { id: "departments", label: "Службы", icon: Building2 },
  { id: "assistant", label: "Вопрос по данным", icon: Sparkles },
];
const ALL_PAGES: Page[] = [...pages.map((p) => p.id), "sources"];
const FILTERS_KEY = "unitou-filters";
const SUBTITLES: Record<Page, string> = {
  overview: "Обращения студентов, срочные вопросы и результаты работы служб университета.",
  portal: "Открытая лента: студенты пишут и голосуют, службы отвечают публично — как в Unitu.",
  map: "Корпуса и кампусы на карте: где больше жалоб и что внутри. Можно включить геолокацию.",
  floors: "Главный корпус А: 5 этажей, кабинеты служб и деканатов, поиск по номеру.",
  campus: "Корпуса, кампусы и кабинеты служб: куда идти студенту и где больше всего жалоб.",
  appeals: "Все обращения студентов в одном рабочем пространстве.",
  problems: "От отдельных сообщений — к общей картине проблемы.",
  work: "Что просрочено, что скоро истекает и сколько работы у каждого отдела.",
  places: "Где жалуются чаще и на что — по корпусам, общежитиям и аудиториям.",
  mood: "Как меняется настроение студентов, что их тревожит и что изменилось к прошлому периоду.",
  departments: "Распределение обращений и результаты работы подразделений.",
  assistant: "Находите ответы в обращениях и переходите к первоисточникам.",
  sources: "Управляйте данными, на которых строится аналитика.",
};

function loadFilters(): UiFilters {
  try {
    const saved = JSON.parse(localStorage.getItem(FILTERS_KEY) || "null");
    if (saved && typeof saved === "object")
      return { ...defaultUiFilters, ...saved, cluster_id: "", review: false, stale: false, overdue: false, location: "" };
  } catch {
    /* сохранённых фильтров нет */
  }
  return defaultUiFilters;
}

function pageFromHash(): Page {
  const key = location.hash.slice(1) as Page;
  return ALL_PAGES.includes(key) ? key : "overview";
}

export default function App() {
  const [boot, setBoot] = useState<"checking" | "login" | "ready">("checking");
  const [student, setStudent] = useState(() => location.hash.startsWith("#student"));
  const [lang, setLangState] = useState<Lang>(getLang);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      return localStorage.getItem("unitou-theme") === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("unitou-theme", theme);
    } catch {
      /* хранилище недоступно */
    }
  }, [theme]);
  const switchLang = (next: Lang) => {
    setLang(next);
    setLangState(next);
  };
  const [serverUp, setServerUp] = useState(false);
  const [backend, setBackend] = useState<Backend | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [page, setPage] = useState<Page>(pageFromHash);
  const [filters, setFilters] = useState<UiFilters>(loadFilters);
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [department, setDepartment] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [reviewCount, setReviewCount] = useState(0);
  const modal = useRef<HTMLDialogElement>(null);
  const portalApi = useMemo<PortalApi>(
    () =>
      backend?.mode === "server" ? new ServerPortal(savedToken()) : new LocalPortal(user?.role === "teacher" ? "teacher" : "student"),
    [backend, user],
  );
  const studentApi = useMemo<PortalApi>(() => (serverUp ? new ServerPortal(null) : new LocalPortal()), [serverUp]);
  const uploadRef = useRef<HTMLInputElement>(null);

  const logout = useCallback(() => {
    clearToken();
    setBackend(null);
    setUser(null);
    setMeta(null);
    setBoot("login");
  }, []);

  // Запуск: сервер с сохранённым токеном → вход → демо-режим.
  useEffect(() => {
    (async () => {
      const up = await serverAvailable();
      setServerUp(up);
      const token = savedToken();
      if (up && token) {
        const b = new ServerBackend(token, logout);
        try {
          setUser(await b.me());
          setBackend(b);
          setBoot("ready");
          return;
        } catch {
          clearToken();
        }
      }
      setBoot("login");
    })();
  }, [logout]);

  useEffect(() => {
    if (!backend) return;
    backend.meta().then(setMeta, (e: Error) => setNotice(e.message));
  }, [backend, version]);

  useEffect(() => {
    if (!backend) return;
    backend
      .items({ ...defaultUiFilters, days: 0, review: true }, 0, 1)
      .then((r) => setReviewCount(r.total), () => setReviewCount(0));
  }, [backend, version]);

  useEffect(() => {
    try {
      localStorage.setItem(FILTERS_KEY, JSON.stringify(filters));
    } catch {
      /* хранилище недоступно */
    }
  }, [filters]);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(""), 6500);
    return () => clearTimeout(id);
  }, [notice]);

  useEffect(() => {
    const onHash = () => setPage(pageFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (selected || importOpen || help || aiOpen) {
      if (!modal.current?.open) modal.current?.showModal();
    } else modal.current?.close();
  }, [selected, importOpen, help, aiOpen]);

  // Сотрудник подразделения видит только свою сферу — фильтр фиксирован.
  const effective = useMemo<UiFilters>(
    () => (user?.role === "department" && user.department ? { ...filters, department: user.department } : filters),
    [filters, user],
  );

  const navigate = useCallback((next: Page) => {
    setPage(next);
    location.hash = next;
    setMobile(false);
    if (next !== "departments") setDepartment(null);
  }, []);
  const setFilter = useCallback(<K extends keyof UiFilters>(key: K, value: UiFilters[K]) => {
    setFilters((f) => ({ ...f, [key]: value }));
  }, []);
  const drill = useCallback(
    (patch: Partial<UiFilters>) => {
      setFilters((f) => ({ ...f, ...patch }));
      navigate("appeals");
    },
    [navigate],
  );
  const changed = useCallback(() => setVersion((v) => v + 1), []);
  const closeModal = () => {
    setSelected(null);
    setImportOpen(false);
    setHelp(false);
    setAiOpen(false);
  };

  async function onUpload(file?: File) {
    if (!file || !backend) return;
    try {
      const r = await backend.importFile(file);
      setImportOpen(false);
      setFilters({ ...defaultUiFilters, days: 0 });
      navigate("appeals");
      changed();
      setNotice(`Добавлено: ${r.added}. Пропущено повторов: ${r.duplicate}.${r.spam ? ` Спам: ${r.spam}.` : ""}`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Не удалось прочитать файл.");
    } finally {
      if (uploadRef.current) uploadRef.current.value = "";
    }
  }

  async function download(kind: "csv" | "xlsx") {
    try {
      await backend?.download(kind, effective);
    } catch (e) {
      setNotice(e instanceof ApiError || e instanceof Error ? e.message : "Не удалось выгрузить");
    }
  }

  if (student && boot !== "checking")
    return (
      <StudentPortal
        api={studentApi}
        lang={lang}
        switchLang={switchLang}
        theme={theme}
        setTheme={setTheme}
        onStaff={() => {
          setStudent(false);
          history.replaceState(null, "", location.pathname);
        }}
      />
    );
  if (boot === "checking")
    return (
      <div className="login-shell">
        <span className="spinner" />
      </div>
    );
  if (boot === "login" || !backend || !user)
    return (
      <Login
        serverUp={serverUp}
        onLogin={(token, u) => {
          setBackend(new ServerBackend(token, logout));
          setUser(u);
          setBoot("ready");
        }}
        onStudent={() => {
          setStudent(true);
          history.replaceState(null, "", "#student");
        }}
        onDemo={(role) => {
          setBackend(new LocalBackend());
          setUser(role === "teacher" ? localTeacher : localUser);
          setFilters({ ...defaultUiFilters });
          setBoot("ready");
        }}
      />
    );

  const title = page === "sources" ? t("Источники данных") : pages.find((p) => p.id === page)?.label;
  const filtersActive =
    JSON.stringify({ ...effective, department: user.role === "department" ? "all" : effective.department }) !==
    JSON.stringify(defaultUiFilters);
  const sources = meta?.sources ?? [];
  if (user.role === "teacher")
    return <TeacherPortal api={portalApi} user={user} onLogout={logout} lang={lang} switchLang={switchLang} theme={theme} setTheme={setTheme} />;

  const accountMenu = {
    name: user.full_name || user.username,
    role: user.role_label,
    info: {
      rows: [
        ["Логин", user.username],
        ["Роль", user.role_label],
        ["Служба", user.department || "Все службы"],
      ] as [string, string][],
      notes: [
        user.can_edit ? "Может менять статус и отвечать на обращения" : "Только просмотр, без изменений",
        user.can_read_direct ? "Видит личные обращения из Telegram" : "Личные обращения скрыты",
        user.department ? "Видит обращения только своей службы" : "Видит обращения всех служб",
      ],
    },
    exitLabel: "Выйти",
    onExit: logout,
    lang,
    switchLang,
    theme,
    setTheme,
  };

  return (
    <div className="app-shell" key={lang}>
      {mobile && <button className="sidebar-scrim" aria-label={t("Закрыть меню")} onClick={() => setMobile(false)} />}
      <aside className={`sidebar ${mobile ? "open" : ""}`}>
        <a className="brand" href="#overview" onClick={() => navigate("overview")}>
          <span className="brand-icon">
            <GraduationCap size={26} aria-hidden="true" />
          </span>
          <span>
            Uni<span className="brand-light">TOU</span>
            <small>{t("Голос студентов")}</small>
          </span>
        </a>
        <div className="city-picker">
          <span className="city-emblem">
            <Building2 size={20} />
          </span>
          <span>
            <strong>{t("Торайгыров университет")}</strong>
            <small>{t("Павлодар, Казахстан")}</small>
          </span>
          <MapPin size={15} />
        </div>
        <div className="nav-label">{t("РАЗДЕЛЫ")}</div>
        <nav aria-label={t("Основная навигация")}>
          {pages.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`nav-item ${page === id ? "active" : ""}`} aria-current={page === id ? "page" : undefined} onClick={() => navigate(id)}>
              <Icon size={19} />
              <span>{t(label)}</span>
            </button>
          ))}
        </nav>
        <div className="nav-label second">{t("УПРАВЛЕНИЕ")}</div>
        <button className={`nav-item ${page === "sources" ? "active" : ""}`} aria-current={page === "sources" ? "page" : undefined} onClick={() => navigate("sources")}>
          <Radio size={19} />
          <span>{t("Источники данных")}</span>
        </button>
        <button className="nav-item" onClick={() => setHelp(true)}>
          <CircleHelp size={19} />
          <span>{t("Как это работает")}</span>
        </button>
        <div className="sidebar-bottom">
          <div className="demo-card">
            <span className="demo-card-icon">
              <Sparkles size={19} />
            </span>
            <strong>{backend.mode === "server" ? (meta?.llm ? t("Автоматический разбор включён") : t("Упрощённый разбор по словам")) : t("Демонстрационный режим")}</strong>
            <p>
              {backend.mode === "server"
                ? t("Новости собираются каждый час. Система подсказывает тему и срочность, решение принимает сотрудник.")
                : "Данные выдуманные и хранятся только в этом браузере."}
            </p>
            <span className="demo-tag">{backend.mode === "server" ? t("Работает онлайн") : t("Без сервера")}</span>
            {backend.mode === "server" && user.role === "admin" && (
              <button className="demo-ai-button" onClick={() => setAiOpen(true)}>
                <KeyRound size={15} /> {meta?.llm ? t("Настроить ИИ") : t("Подключить ИИ")}
              </button>
            )}
          </div>
          <div className="profile">
            <AccountMenu variant="sidebar" {...accountMenu} />
            <button className="icon-button" aria-label={t("Выйти")} title={t("Выйти")} onClick={logout}>
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <button className="icon-button mobile-menu" aria-label={t("Открыть меню")} onClick={() => setMobile(true)}>
              <Menu size={22} />
            </button>
            <span>{t("Рабочее пространство")}</span>
            <ChevronRight size={14} />
            <strong>{t(title ?? "")}</strong>
          </div>
          <div className="topbar-right">
            <span className="demo-indicator">
              <i className={backend.mode === "server" ? "live" : ""} />
              {backend.mode === "server" ? t("Данные с сервера") : t("Демо, 28 октября 2026")}
            </span>
            <button
              className="icon-button notification"
              aria-label={`Обращений на проверку: ${reviewCount}`}
              title={`На проверку: ${reviewCount}`}
              onClick={() => {
                setFilters({ ...defaultUiFilters, days: 0, review: true });
                navigate("appeals");
              }}
            >
              <Bell size={19} />
              {reviewCount > 0 && <i />}
            </button>
            <div className="lang-switch" role="group" aria-label={t("Язык интерфейса")}>
              {(["ru", "kz"] as const).map((l) => (
                <button key={l} className={lang === l ? "active" : ""} aria-pressed={lang === l} onClick={() => switchLang(l)}>
                  {l === "ru" ? t("РУС") : t("ҚАЗ")}
                </button>
              ))}
            </div>
            <button
              className="icon-button theme-toggle"
              aria-label={theme === "dark" ? t("Светлая тема") : t("Тёмная тема")}
              title={theme === "dark" ? t("Светлая тема") : t("Тёмная тема")}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <AccountMenu variant="topbar" {...accountMenu} />
          </div>
        </header>
        <main data-page={page}>
          <div className="page-heading">
            <div>
              <h1 className={page === "overview" ? "overview-title" : undefined}>
                {page === "overview" ? t("Обзор университета") : department && page === "departments" ? t(department) : t(title ?? "")}
                {page === "overview" && (
                  <span className="overview-heart" aria-hidden="true">
                    <GraduationCap size={25} strokeWidth={1.6} />
                  </span>
                )}
              </h1>
              <p>{t(SUBTITLES[page])}</p>
            </div>
            <div className="heading-actions">
              <button className="button secondary" title={t("Скачать обращения в формате CSV")} onClick={() => download("csv")}>
                <ArrowDownToLine size={16} />
                CSV
              </button>
              {backend.mode === "server" && (
                <button className="button secondary" title={t("Скачать таблицу Excel")} onClick={() => download("xlsx")}>
                  <FileSpreadsheet size={16} />
                  XLSX
                </button>
              )}
              {(
                <button
                  className="button secondary"
                  title={t("Скачать отчёт Word")}
                  onClick={() => backend.reportDocx("week").catch((e: Error) => setNotice(e.message))}
                >
                  <FileText size={16} />
                  DOCX
                </button>
              )}
              <button className="button secondary" onClick={() => window.print()} title={t("Сохранить страницу как PDF")}>
                <Printer size={16} />
                PDF
              </button>
              {user.can_edit && (
                <button className="button primary" onClick={() => setImportOpen(true)}>
                  <Plus size={17} />
                  {t("Загрузить данные")}
                </button>
              )}
            </div>
          </div>
          {page !== "assistant" && page !== "sources" && (
            <>
              <div className="filters">
                <div className="filter-left">
                  <Clock3 size={16} />
                  <select aria-label={t("Период")} value={filters.days} onChange={(e) => setFilter("days", Number(e.target.value))}>
                    <option value={1}>{backend.mode === "server" ? t("Последние 24 часа") : t("28 октября 2026")}</option>
                    <option value={7}>{t("Последние 7 дней")}</option>
                    <option value={14}>{t("Последние 14 дней")}</option>
                    <option value={30}>{t("Последние 30 дней")}</option>
                    <option value={0}>{t("За всё время")}</option>
                  </select>
                  <span className="filter-divider" />
                  <select
                    aria-label={t("Подразделение")}
                    value={effective.department}
                    disabled={user.role === "department"}
                    onChange={(e) => setFilter("department", e.target.value)}
                  >
                    <option value="all">{t("Все службы")}</option>
                    {meta?.departments.map((d) => (
                      <option key={d.name} value={d.name}>{t(d.name)}</option>
                    ))}
                  </select>
                  <span className="filter-divider" />
                  <select aria-label={t("Источник")} value={filters.source} onChange={(e) => setFilter("source", e.target.value)}>
                    <option value="all">{t("Все источники")}</option>
                    {sources.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  className={`button filter-button ${showFilters ? "selected" : ""}`}
                  onClick={() => setShowFilters((v) => !v)}
                  aria-expanded={showFilters}
                >
                  <Filter size={15} />
                  Фильтры
                  {filtersActive && <span className="active-filter" />}
                </button>
              </div>
              {showFilters && (
                <div className="extra-filters">
                  <label>
                    {t("Тональность")}
                    <select value={filters.sentiment} onChange={(e) => setFilter("sentiment", e.target.value)}>
                      <option value="all">{t("Любая")}</option>
                      {Object.entries(sentimentLabels).map(([k, v]) => (
                        <option value={k} key={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t("Приоритет")}
                    <select value={filters.priority} onChange={(e) => setFilter("priority", e.target.value)}>
                      <option value="all">{t("Любой")}</option>
                      {Object.entries(priorityLabels).map(([k, v]) => (
                        <option value={k} key={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t("Статус")}
                    <select value={filters.status} onChange={(e) => setFilter("status", e.target.value)}>
                      <option value="all">{t("Любой")}</option>
                      <option value="open">{t("Нерешённые")}</option>
                      <option value="done">{t("Решено и закрыто")}</option>
                      {meta?.statuses.map((s) => (
                        <option key={s} value={s}>{t(s)}</option>
                      ))}
                    </select>
                  </label>
                  {backend.mode === "server" && (
                    <label>
                      Direct
                      <select value={filters.direct} onChange={(e) => setFilter("direct", e.target.value as UiFilters["direct"])}>
                        <option value="include">{t("Все обращения")}</option>
                        <option value="only">{t("Только Direct")}</option>
                        <option value="exclude">{t("Без Direct")}</option>
                      </select>
                    </label>
                  )}
                  <button className="text-button" onClick={() => setFilters(defaultUiFilters)}>
                    {t("Сбросить фильтры")}
                  </button>
                </div>
              )}
              {(filters.review || filters.cluster_id || filters.q || filters.overdue || filters.stale || filters.location) && (
                <div className="selection-note">
                  <span>
                    {[
                      filters.overdue && "Только просроченные",
                      filters.stale && "Не решены больше 3 дней",
                      filters.location && `Место: ${filters.location}`,
                      filters.review && "Требуют ручной проверки",
                      filters.cluster_id && "Выбрана одна проблема",
                      filters.q && `Поиск: «${filters.q}»`,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                  <button
                    className="text-button"
                    onClick={() => setFilters((f) => ({ ...f, review: false, cluster_id: "", q: "", overdue: false, stale: false, location: "" }))}
                  >
                    {t("Снять ограничение")}
                    <X size={13} />
                  </button>
                </div>
              )}
            </>
          )}
          <Suspense fallback={<div className="empty"><span className="spinner" /></div>}>
            {page === "overview" && (
              <OverviewPage
                backend={backend}
                filters={effective}
                version={version}
                drill={drill}
                openItem={setSelected}
                openPage={navigate}
                showHelp={() => setHelp(true)}
              />
            )}
            {page === "appeals" && (
              <AppealsPage backend={backend} filters={effective} version={version} setFilter={setFilter} openItem={setSelected} />
            )}
            {page === "problems" && meta && (
              <ProblemsPage
                backend={backend}
                filters={effective}
                version={version}
                meta={meta}
                user={user}
                drill={drill}
                onChanged={changed}
                notify={setNotice}
              />
            )}
            {page === "work" && (
              <WorkPage backend={backend} filters={effective} version={version} drill={drill} openItem={setSelected} />
            )}
            {page === "places" && <PlacesPage backend={backend} filters={effective} version={version} drill={drill} />}
            {page === "portal" && (
              <PortalPage
                api={portalApi}
                user={user}
                openItem={setSelected}
                openStudent={() => {
                  setStudent(true);
                  history.replaceState(null, "", "#student");
                }}
              />
            )}
            {page === "map" && <MapPage backend={backend} filters={effective} version={version} drill={drill} onFloors={() => navigate("floors")} />}
            {page === "floors" && <FloorPlan />}
            {page === "campus" && <CampusPage backend={backend} filters={effective} version={version} drill={drill} />}
            {page === "mood" && <MoodPage backend={backend} filters={effective} version={version} drill={drill} />}
            {page === "departments" && (
              <DepartmentsPage
                backend={backend}
                filters={effective}
                version={version}
                selected={user.role === "department" ? user.department : department}
                select={setDepartment}
                drill={drill}
                openItem={setSelected}
              />
            )}
            {page === "assistant" && <AssistantPage backend={backend} llm={Boolean(meta?.llm)} openItem={setSelected} />}
            {page === "sources" && (
              <SourcesPage
                backend={backend}
                version={version}
                user={user}
                drill={drill}
                onImport={() => setImportOpen(true)}
                onChanged={changed}
                notify={setNotice}
              />
            )}
          </Suspense>
          <footer>
            <span>
              <Activity size={14} />
              UniTOU <span className="footer-sep">/</span>{t("Торайгыров университет")}
            </span>
            <span>
              {backend.mode === "server"
                ? t("Публичные источники, персональные данные скрыты, решения ИИ проверяет сотрудник")
                : "Демонстрационные данные, изменения сохраняются в браузере"}
            </span>
            <button onClick={() => setHelp(true)}>{t("О проекте")}</button>
          </footer>
        </main>
      </div>
      {notice && (
        <div className="toast" role="status">
          <CircleHelp size={18} />
          <span>{notice}</span>
          <button aria-label={t("Закрыть уведомление")} onClick={() => setNotice("")}>
            <X size={16} />
          </button>
        </div>
      )}
      <dialog
        ref={modal}
        className="modal"
        onCancel={closeModal}
        onClick={(e) => {
          if (e.target === e.currentTarget) closeModal();
        }}
      >
        <button className="modal-close icon-button" aria-label={t("Закрыть окно")} onClick={closeModal}>
          <X size={22} />
        </button>
        {selected && meta && (
          <ItemModal
            id={selected}
            backend={backend}
            meta={meta}
            user={user}
            onChanged={changed}
            onClose={closeModal}
            notify={setNotice}
          />
        )}
        {importOpen && (
          <>
            <div className="eyebrow">{t("ДОБАВЛЕНИЕ ОБРАЩЕНИЙ")}</div>
            <h2>{t("Загрузить данные")}</h2>
            <p>
              {backend.mode === "server" ? t("CSV в UTF-8 или XLSX, до 5 МБ") : t("CSV в UTF-8, до 2 МБ")} и 5000 строк. Обязательные колонки:{" "}
              <code>text, source, date</code>{t(". Дата — ISO, например")} <code>2026-10-28T10:00:00+05:00</code>. Необязательные:{" "}
              <code>department, sentiment, priority, status, location, url</code>.
            </p>
            <div className="upload-zone">
              <Upload size={30} />
              <strong>{t("Выберите файл")}</strong>
              <span>
                {backend.mode === "server"
                  ? t("Без разметки — ИИ определит тему, тональность и приоритет")
                  : "Только публичные обезличенные сообщения"}
              </span>
              <input
                ref={uploadRef}
                type="file"
                accept={backend.mode === "server" ? ".csv,.xlsx,text/csv" : ".csv,text/csv"}
                aria-label={t("Файл с обращениями")}
                onChange={(e) => onUpload(e.target.files?.[0])}
              />
            </div>
            <button
              className="text-button"
              onClick={() => {
                const blob = new Blob([csvExport(createSeed().slice(0, 3))], { type: "text/csv;charset=utf-8" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "unitou-example.csv";
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              <ArrowDownToLine size={16} />
              {t("Скачать пример")}
            </button>
          </>
        )}
        {aiOpen && (
          <div className="ai-modal">
            <AiKeyPanel backend={backend} notify={setNotice} onChanged={changed} />
          </div>
        )}
        {help && (
          <>
            <h2>{t("Университет, в котором слышат студентов")}</h2>
            <ol className="help-steps">
              <li>{t("Каждый час система читает открытые каналы университета: Telegram, Google Новости, а при наличии ключей — Instagram, X и VK. Личные сообщения студенты пишут только в официальный бот университета (Telegram, WhatsApp).")}</li>
              <li>{t("Повторы и реклама отбрасываются, телефоны, ИИН и имена скрываются.")}</li>
              <li>{t("Для каждого сообщения определяется служба (общежития, учебный процесс, IT…), жалоба это или благодарность, и коротко объясняется почему.")}</li>
              <li>{t("Если система не уверена — сообщение попадает в список «Проверить вручную».")}</li>
              <li>{t("Похожие жалобы об одном месте собираются в одну проблему. Срочность растёт, когда жалоб много, они быстро прибавляются, есть угроза людям или проблема долго не решается.")}</li>
              <li>{t("У каждого обращения есть срок решения: срочные — сутки, средние — 3 дня, обычные — неделя. Просроченные видны на странице «Сроки и очередь».")}</li>
              <li>{t("При резком росте жалоб или срочном обращении руководство получает сообщение в Telegram, по понедельникам — отчёт по отделам.")}</li>
              <li>{t("Сотрудник подтверждает или исправляет тему, передаёт проблему в службу и отмечает, когда она решена. На личные обращения можно ответить студенту — ответ уходит только после нажатия сотрудника.")}</li>
            </ol>
            <p>
              {t("«Настроение студентов» — доля благодарностей минус доля жалоб: ниже нуля значит, что жалоб больше. PDF — кнопка печати: выберите «Сохранить как PDF».")}
            </p>
            <div className="explanation">
              <ShieldCheck size={21} />
              <p>
                Решения системы рекомендательные. Личная переписка студентов не собирается; Direct — только сообщения, отправленные в
                официальный бот, и их текст видят только уполномоченные роли.
              </p>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}

import { t, type Lang } from "../lib/i18n";
import { useState, type ReactNode } from "react";
import { Building2, ChevronRight, GraduationCap, LogOut, MapPin, Menu, Moon, Sun } from "lucide-react";

export interface ShellNavItem<P extends string> {
  id: P;
  label: string;
  icon: typeof MapPin;
}

// Та же оболочка, что у администрации (боковая панель, верхняя строка, синий заголовок),
// но со своим набором разделов — для студентов и преподавателей.
export default function RoleShell<P extends string>({
  nav,
  page,
  setPage,
  title,
  subtitle,
  roleLabel,
  userName,
  tagline,
  sideNote,
  onExit,
  exitLabel,
  lang,
  switchLang,
  theme,
  setTheme,
  children,
}: {
  nav: ShellNavItem<P>[];
  page: P;
  setPage: (p: P) => void;
  title: string;
  subtitle: string;
  roleLabel: string;
  userName: string;
  tagline: string;
  sideNote?: ReactNode;
  onExit: () => void;
  exitLabel: string;
  lang: Lang;
  switchLang: (l: Lang) => void;
  theme: "light" | "dark";
  setTheme: (t: "light" | "dark") => void;
  children: ReactNode;
}) {
  const [mobile, setMobile] = useState(false);
  const go = (p: P) => {
    setPage(p);
    setMobile(false);
    window.scrollTo({ top: 0 });
  };
  return (
    <div className="app-shell" key={lang}>
      {mobile && <button className="sidebar-scrim" aria-label={t("Закрыть меню")} onClick={() => setMobile(false)} />}
      <aside className={`sidebar ${mobile ? "open" : ""}`}>
        <a className="brand" href="#" onClick={(e) => { e.preventDefault(); go(nav[0].id); }}>
          <span className="brand-icon">
            <GraduationCap size={26} aria-hidden="true" />
          </span>
          <span>
            Uni<span className="brand-light">TOU</span>
            <small>{t(tagline)}</small>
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
          {nav.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`nav-item ${page === id ? "active" : ""}`} aria-current={page === id ? "page" : undefined} onClick={() => go(id)}>
              <Icon size={19} />
              <span>{t(label)}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          {sideNote && <div className="demo-card">{sideNote}</div>}
          <div className="profile">
            <span className="avatar">{userName.slice(0, 2).toUpperCase()}</span>
            <span>
              <strong>{t(userName)}</strong>
              <small>{t(roleLabel)}</small>
            </span>
            <button className="icon-button" aria-label={t(exitLabel)} title={t(exitLabel)} onClick={onExit}>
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
            <span>{t(roleLabel)}</span>
            <ChevronRight size={14} />
            <strong>{t(title)}</strong>
          </div>
          <div className="topbar-right">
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
            <button className="button secondary exit-button" onClick={onExit}>
              <LogOut size={15} /> <span>{t(exitLabel)}</span>
            </button>
          </div>
        </header>
        <main data-page={page}>
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                <svg className="city-pulse" viewBox="0 0 76 24" aria-hidden="true">
                  <path d="M1 12h16l5-5 7 14 9-19 8 15 5-5h24" />
                </svg>
                <span />
                {t("ТОРАЙГЫРОВ УНИВЕРСИТЕТ · ОБРАТНАЯ СВЯЗЬ СТУДЕНТОВ")}
              </div>
              <h1>{t(title)}</h1>
              <p>{t(subtitle)}</p>
            </div>
          </div>
          <div className="role-content">{children}</div>
          <footer className="role-footer">{t("UniTOU — учебный проект, не официальный сервис университета.")}</footer>
        </main>
      </div>
    </div>
  );
}

import { t, type Lang } from "../lib/i18n";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronUp, LogOut, Moon, Sun, X } from "lucide-react";

export interface AccountInfo {
  /** Строки «название — значение»: логин, роль, служба. */
  rows: [string, string][];
  /** Что доступно этому входу. */
  notes: string[];
}

// Меню аккаунта: открывается по клику на аватар (в боковой панели или в верхней строке).
// Рисуется в document.body, чтобы стили тёмной боковой панели на него не влияли и оно не обрезалось.
export default function AccountMenu({
  variant,
  name,
  role,
  info,
  exitLabel,
  onExit,
  lang,
  switchLang,
  theme,
  setTheme,
}: {
  variant: "sidebar" | "topbar";
  name: string;
  role: string;
  info: AccountInfo;
  exitLabel: string;
  onExit: () => void;
  lang: Lang;
  switchLang: (l: Lang) => void;
  theme: "light" | "dark";
  setTheme: (t: "light" | "dark") => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({});
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const initials = name.slice(0, 2).toUpperCase();

  useLayoutEffect(() => {
    if (!open || !trigger.current || !panel.current) return;
    const r = trigger.current.getBoundingClientRect();
    const width = Math.min(300, window.innerWidth - 16);
    const h = panel.current.offsetHeight;
    const vh = window.innerHeight;
    // Над аватаром в боковой панели, под ним в верхней строке; если не помещается — с другой стороны.
    let top = variant === "sidebar" ? r.top - h - 8 : r.bottom + 8;
    if (variant === "sidebar" && top < 8) top = r.bottom + 8;
    if (variant === "topbar" && top + h > vh - 8) top = r.top - h - 8;
    top = Math.max(8, Math.min(top, vh - h - 8));
    const left =
      variant === "sidebar" ? Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) : Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
    setPos({ top, left, width, visibility: "visible" });
  }, [open, variant]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const n = e.target as Node;
      if (!panel.current?.contains(n) && !trigger.current?.contains(n)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`account-trigger in-${variant}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("Аккаунт")}
        title={t("Аккаунт")}
        onClick={() => {
          setPos({ visibility: "hidden", top: 0, left: 0, width: Math.min(300, window.innerWidth - 16) });
          setOpen((v) => !v);
        }}
      >
        <span className={`avatar ${variant === "topbar" ? "small" : ""}`}>{initials}</span>
        {variant === "sidebar" && (
          <>
            <span className="account-trigger-text">
              <strong>{t(name)}</strong>
              <small>{t(role)}</small>
            </span>
            <ChevronUp size={15} className={`account-chevron ${open ? "" : "closed"}`} aria-hidden="true" />
          </>
        )}
      </button>
      {open &&
        createPortal(
          <div ref={panel} className="account-menu" role="dialog" aria-label={t("Аккаунт")} style={pos}>
            <div className="account-head">
              <span className="avatar account-avatar">{initials}</span>
              <span>
                <strong>{t(name)}</strong>
                <small>{t(role)}</small>
              </span>
              <button type="button" className="icon-button" aria-label={t("Закрыть")} onClick={() => setOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <dl className="account-rows">
              {info.rows.map(([k, v]) => (
                <div key={k}>
                  <dt>{t(k)}</dt>
                  <dd>{t(v)}</dd>
                </div>
              ))}
            </dl>
            {info.notes.length > 0 && (
              <ul className="account-notes">
                {info.notes.map((n) => (
                  <li key={n}>
                    <Check size={14} aria-hidden="true" />
                    <span>{t(n)}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="account-settings">
              <div className="account-setting">
                <span>{t("Язык")}</span>
                <div className="lang-switch" role="group" aria-label={t("Язык интерфейса")}>
                  {(["ru", "kz"] as const).map((l) => (
                    <button key={l} type="button" className={lang === l ? "active" : ""} aria-pressed={lang === l} onClick={() => switchLang(l)}>
                      {l === "ru" ? t("РУС") : t("ҚАЗ")}
                    </button>
                  ))}
                </div>
              </div>
              <div className="account-setting">
                <span>{t("Тема")}</span>
                <button type="button" className="button secondary account-theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
                  {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
                  <span>{theme === "dark" ? t("Светлая тема") : t("Тёмная тема")}</span>
                </button>
              </div>
            </div>
            <button
              type="button"
              className="button secondary account-exit"
              onClick={() => {
                setOpen(false);
                onExit();
              }}
            >
              <LogOut size={15} />
              <span>{t(exitLabel)}</span>
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}

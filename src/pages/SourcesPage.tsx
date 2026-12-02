import { t } from "../lib/i18n";
import { useState } from "react";
import { ArrowRight, Database, KeyRound, Lock, Plus, Radio, RefreshCw, ShieldCheck, TriangleAlert, Upload } from "lucide-react";
import type { Backend } from "../lib/api";
import type { Source, UiFilters, User } from "../lib/types";
import { ErrorNote, fmtDate, Loading, Metric, plural, SourceIcon, useAsync } from "../components/ui";
import TaxonomyEditor from "../components/TaxonomyEditor";
import AiKeyPanel from "../components/AiKeyPanel";

export default function SourcesPage({
  backend,
  version,
  user,
  drill,
  onImport,
  onChanged,
  notify,
}: {
  backend: Backend;
  version: number;
  user: User;
  drill: (patch: Partial<UiFilters>) => void;
  onImport: () => void;
  onChanged: () => void;
  notify: (text: string) => void;
}) {
  const [running, setRunning] = useState<string | null>(null);
  const res = useAsync(() => backend.sources(), [backend, version]);
  const [kind, setKind] = useState<"news_query" | "telegram" | "rss">("news_query");
  const [value, setValue] = useState("");
  const isAdmin = user.role === "admin" && backend.mode === "server";

  async function add() {
    if (!value.trim()) return;
    try {
      const src = await backend.addSource(kind, value.trim());
      notify(`Источник «${src.name}» добавлен. Нажмите «Собрать», чтобы загрузить сообщения.`);
      setValue("");
      onChanged();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Не удалось добавить источник");
    }
  }

  async function saveList(src: Source, key: "usernames" | "domains", text: string) {
    const list = text.split(/[\s,;]+/).map((x) => x.replace(/^@/, "").trim()).filter(Boolean);
    try {
      await backend.updateSource(src.id, { config: { ...(src.config ?? {}), [key]: list } });
      notify("Сохранено");
      onChanged();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Не удалось сохранить");
    }
  }

  async function toggle(src: Source) {
    try {
      await backend.updateSource(src.id, { enabled: !src.enabled });
      onChanged();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Не удалось изменить");
    }
  }

  async function run(id: string) {
    setRunning(id);
    try {
      const r = await backend.runSource(id);
      notify(r.status === "ok" ? `Собрано: новых ${r.added}, повторов ${r.duplicates}` : `Ошибка сбора: ${r.error}`);
      onChanged();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Не удалось запустить сбор");
    } finally {
      setRunning(null);
    }
  }

  async function runAll() {
    try {
      const r = await backend.runAll();
      notify(r.started ? "Сбор запущен. Новые обращения появятся через несколько минут." : "Сбор уже идёт.");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Не удалось запустить сбор");
    }
  }

  return (
    <>
      {res.data?.summary && (
        <section className="metrics metrics-6" aria-label={t("Сводка по источникам")}>
          <Metric label={t("Активных источников")} value={res.data.summary.active} icon={Radio} footer={`${t("Сбор каждые")} ${res.data.summary.interval_minutes} ${t("мин")}`} onClick={() => undefined} />
          <Metric label={t("Записей всего")} value={res.data.summary.total} icon={Database} footer={`${t("Новых за сутки:")} ${res.data.summary.added_24h}`} onClick={() => drill({ days: 0 })} />
          <Metric label={t("Доля Direct")} value={`${res.data.summary.direct_share}%`} icon={Lock} tone="purple" footer={`${res.data.summary.direct} ${t("личных обращений")}`} onClick={() => drill({ direct: "only", days: 0 })} />
          <Metric label={t("Сборов за сутки")} value={res.data.summary.runs_24h} icon={RefreshCw} footer={`${t("Спам отсеян:")} ${res.data.summary.spam_24h}`} onClick={() => undefined} />
          <Metric label={t("Ошибок за сутки")} value={res.data.summary.errors_24h} icon={TriangleAlert} tone={res.data.summary.errors_24h ? "orange" : ""} footer={t("Подробности — в журнале сбора")} onClick={() => undefined} />
        </section>
      )}
      {isAdmin && <AiKeyPanel backend={backend} notify={notify} onChanged={onChanged} />}
      <div className="source-notice">
        <ShieldCheck size={22} />
        <div>
          <strong>
            {backend.mode === "server" ? t("Только публичные данные и обращения в официальный бот") : t("Данные хранятся только в вашем браузере")}
          </strong>
          <p>
            {backend.mode === "server"
              ? t("Система сама читает открытые каналы и новости университета. Личные сообщения принимаются только через официальный бот университета. Телефоны, ИИН и имена скрываются.")
              : "Демо-режим без сервера: живые источники, ИИ и Direct недоступны. Не загружайте персональные данные."}
          </p>
        </div>
        {backend.mode === "server" && user.can_edit && (
          <button className="button primary" onClick={runAll}>
            <RefreshCw size={15} /> {t("Собрать всё")}
          </button>
        )}
      </div>
      {res.error && <ErrorNote text={res.error} />}
      {!res.data ? (
        <Loading />
      ) : (
        <>
          {(() => {
            const needsToken = (x: Source) => (x.configured === undefined ? x.type === "direct" && !x.enabled : x.configured === false);
            const active = res.data.sources.filter((x) => !needsToken(x));
            const waiting = res.data.sources.filter(needsToken);
            const card = (s: Source) => {
              const listKey = s.type === "instagram" ? "usernames" : s.type === "vk" ? "domains" : null;
              const list = listKey && Array.isArray(s.config?.[listKey]) ? (s.config?.[listKey] as string[]).join(", ") : "";
              const status =
                needsToken(s) ? t("Нужен ключ доступа")
                : s.last_status === "error" ? t("Ошибка при сборе")
                : s.last_status === "needs_config" ? t("Нужна настройка")
                : !s.enabled ? t("Выключен")
                : s.last_status === "ok" ? t("Работает") : t("Включён");
              return (
                <section className="panel source-card" key={s.id}>
                  <SourceIcon source={s.name} direct={s.type === "direct"} />
                  <h2>{s.name}</h2>
                  <p>
                    {s.items} {plural(s.items, "запись", "записи", "записей")} ·{" "}
                    {s.type === "direct" ? (
                      <>
                        <Lock size={11} /> {t("приватные обращения")}
                      </>
                    ) : s.last_run ? (
                      `последний сбор ${fmtDate(s.last_run)}`
                    ) : (
                      "ещё не собирали"
                    )}
                  </p>
                  <span className={`subtle-chip ${needsToken(s) || s.last_status === "error" ? "warn" : ""}`}>{status}</span>
                  {needsToken(s) && s.requires && (
                    <small className="source-need">
                      <KeyRound size={11} /> {t("Чтобы включить, администратор добавляет на сервере:")} {s.requires}
                    </small>
                  )}
                  {s.last_error && !needsToken(s) && <small className="source-error">{s.last_error}</small>}
                  {isAdmin && listKey && (
                    <form
                      className="source-config"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const input = (e.currentTarget.elements.namedItem("list") as HTMLInputElement).value;
                        void saveList(s, listKey, input);
                      }}
                    >
                      <input
                        name="list"
                        defaultValue={list}
                        placeholder={listKey === "usernames" ? t("аккаунты через запятую: akimat_pvl") : t("сообщества через запятую: pavlodar")}
                        aria-label={t("Какие аккаунты читать")}
                      />
                      <button className="button" type="submit">{t("Сохранить")}</button>
                    </form>
                  )}
                  <div className="source-actions">
                    {s.type !== "direct" && user.can_edit && !needsToken(s) && (
                      <button className="text-button" disabled={running !== null} onClick={() => run(s.id)}>
                        <RefreshCw size={14} className={running === s.id ? "spin" : ""} /> {t("Собрать")}
                      </button>
                    )}
                    {isAdmin && s.type !== "direct" && (
                      <button className="text-button" onClick={() => toggle(s)}>
                        {s.enabled ? t("Выключить") : t("Включить")}
                      </button>
                    )}
                    <button className="text-button" onClick={() => drill({ source: s.name, days: 0 })}>
                      {t("Обращения")} <ArrowRight size={15} />
                    </button>
                  </div>
                </section>
              );
            };
            return (
              <>
                <div className="source-group-title">{t("Подключены")} · {active.length}</div>
                <div className="source-cards">
                  {active.map(card)}
                  {res.data.other.map((s) => (
                    <section className="panel source-card" key={s.name}>
                      <SourceIcon source={s.name} direct={s.name.startsWith("Direct")} />
                      <h2>{s.name}</h2>
                      <p>
                        {s.items} {plural(s.items, "запись", "записи", "записей")}
                      </p>
                      <span className="subtle-chip">{s.type === "demo" ? t("Пример данных") : s.type === "import" ? t("Загружено из файла") : s.type === "direct" ? t("Личные обращения") : s.type}</span>
                      <button className="text-button" onClick={() => drill({ source: s.name, days: 0 })}>
                        {t("Открыть обращения")} <ArrowRight size={15} />
                      </button>
                    </section>
                  ))}
                </div>
                {waiting.length > 0 && (
                  <>
                    <div className="source-group-title">{t("Готовы к подключению — нужен ключ доступа")} · {waiting.length}</div>
                    <div className="source-cards">{waiting.map(card)}</div>
                  </>
                )}
              </>
            );
          })()}
          {res.data.log.length > 0 && (
            <section className="panel">
              <div className="panel-heading">
                <h2>{t("Журнал сбора")}</h2>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>{t("Время")}</th>
                      <th>{t("Источник")}</th>
                      <th>{t("Получено")}</th>
                      <th>{t("Новых")}</th>
                      <th>{t("Повторов")}</th>
                      <th>{t("Спам")}</th>
                      <th>{t("Ошибка")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {res.data.log.map((l) => (
                      <tr key={l.id}>
                        <td>{fmtDate(l.started_at)}</td>
                        <td>{l.source_id}</td>
                        <td>{l.fetched}</td>
                        <td>{l.added}</td>
                        <td>{l.duplicates}</td>
                        <td>{l.spam}</td>
                        <td className="source-error">{l.error ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
      {isAdmin && (
        <section className="panel source-settings">
          <h2>{t("Добавить источник")}</h2>
          <p>{t("Новости по запросу ищутся в Google Новостях (сайты, СМИ, порталы). Telegram — любой открытый канал. RSS — лента сайта.")}</p>
          <form
            className="add-source"
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label={t("Тип источника")}>
              <option value="news_query">{t("Новости по запросу")}</option>
              <option value="telegram">{t("Telegram-канал")}</option>
              <option value="rss">{t("RSS-лента сайта")}</option>
            </select>
            <input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={kind === "news_query" ? t("например: Экибастуз отопление") : kind === "telegram" ? t("t.me/имя_канала") : t("https://сайт/rss")}
              aria-label={t("Адрес или запрос")}
            />
            <button className="button primary" type="submit" disabled={!value.trim()}>
              <Plus size={15} /> {t("Добавить")}
            </button>
          </form>
        </section>
      )}
      {isAdmin && (
        <section className="panel source-settings">
          <h2>{t("Оповещения руководству в Telegram")}</h2>
          <p>
            {t("Всплески жалоб, срочные обращения (нет воды или тепла в общежитии, экзамен под угрозой) и отчёт по службам каждый понедельник. Добавьте бота университета в чат руководства, а id чата впишите на сервере в ALERT_CHAT_ID.")}
          </p>
          <button
            className="button"
            onClick={async () => {
              try {
                await backend.testAlerts();
                notify("Проверочное сообщение отправлено в чат руководства.");
              } catch (e) {
                notify(e instanceof Error ? e.message : "Не удалось отправить");
              }
            }}
          >
            {t("Отправить проверочное сообщение")}
          </button>
        </section>
      )}
      {(isAdmin || backend.mode === "local") && <TaxonomyEditor backend={backend} notify={notify} />}
      <section className="panel source-settings">
        <h2>{t("Загрузить файл")}</h2>
        <p>
          Загрузка CSV{backend.mode === "server" ? t(" или XLSX") : ""}. Дубликаты пропускаются
          {backend.mode === "server" ? t("; новые записи сразу распределяются по темам и отделам") : ""}.
        </p>
        <button className="button primary" onClick={onImport} disabled={!user.can_edit}>
          <Upload size={16} />
          {t("Импортировать файл")}
        </button>
      </section>
    </>
  );
}

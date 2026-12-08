import { useCallback, useEffect, useRef, useState } from "react";
import { CircleCheck, ClipboardPaste, ExternalLink, Eye, EyeOff, FlaskConical, KeyRound, Plus, RefreshCw, Sparkles, X } from "lucide-react";
import { t } from "../lib/i18n";
import type { AiKeyState, AiSettings, AiTestResult, Backend } from "../lib/api";

const SENTIMENT: Record<string, string> = { negative: "негативный", positive: "позитивный", neutral: "нейтральный" };
const ORIGIN: Record<string, string> = { ui: "добавлен на сайте", env: "настройки сервера", file: "gemini_keys.txt" };

// Подключение ИИ без правки файлов: администратор вставляет бесплатный ключ Gemini прямо на сайте.
// Сервер проверяет ключ у Google, сохраняет его у себя и сразу переразмечает обращения, разобранные по словам.
export default function AiKeyPanel({ backend, notify: toast, onChanged }: { backend: Backend; notify: (text: string) => void; onChanged: () => void }) {
  // Сообщение показываем прямо в панели: всплывающее уведомление в окне закрыто самим окном.
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(null);
  const notify = useCallback((text: string, error = false) => {
    setMsg({ error, text });
    toast(text);
  }, [toast]);
  const [s, setS] = useState<AiSettings | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "check" | "test" | "relabel">("");
  const [test, setTest] = useState<AiTestResult | null>(null);
  const [adding, setAdding] = useState(false);
  const wasRunning = useRef(false);

  const load = useCallback(() => {
    backend.aiSettings().then(
      (r) => {
        setS(r);
        setError("");
      },
      (e: Error) => setError(e.message),
    );
  }, [backend]);

  useEffect(load, [load]);

  // Пока ИИ переразмечает обращения, обновляем прогресс; по окончании — обновляем страницы.
  const running = !!s?.relabel?.running;
  useEffect(() => {
    if (running) {
      wasRunning.current = true;
      const id = setInterval(load, 2500);
      return () => clearInterval(id);
    }
    if (wasRunning.current) {
      wasRunning.current = false;
      onChanged();
      notify(`${t("ИИ разобрал обращений:")} ${s?.relabel?.done ?? 0}`);
    }
  }, [running, load, onChanged, notify, s?.relabel?.done]);

  if (!s) return error ? <section className="panel ai-key off"><p>{error}</p></section> : null;

  async function run<T>(kind: typeof busy, fn: () => Promise<T>, ok?: (r: T) => void) {
    setBusy(kind);
    setMsg(null);
    try {
      const r = await fn();
      ok?.(r);
    } catch (e) {
      notify(e instanceof Error ? e.message : t("Не удалось выполнить"), true);
    } finally {
      setBusy("");
    }
  }

  const save = (key: string, done: () => void) =>
    run("save", () => backend.saveAiKey(key), (r) => {
      setS(r);
      done();
      setAdding(false);
      setTest(null);
      onChanged();
      notify(r.relabel_started ? t("Ключ подключён. ИИ уже разбирает обращения") : t("Ключ проверен и сохранён — ИИ включён"));
    });

  const remove = (k: AiKeyState) => {
    if (!confirm(`${t("Убрать ключ")} ${k.hint}?`)) return;
    void run("check", () => backend.removeAiKey(k.hint), (r) => {
      setS(r);
      setTest(null);
      onChanged();
      notify(r.enabled ? t("Ключ убран") : t("Ключ убран — ИИ выключен, разбор снова по словам"));
    });
  };

  const check = () =>
    run("check", () => backend.checkAiKeys(), (r) => {
      setS(r);
      const bad = (r.key_states ?? []).filter((k) => k.state === "invalid").length;
      notify(bad ? `${t("Google не принял ключей:")} ${bad}` : t("Все ключи работают"), bad > 0);
    });

  const tryIt = () =>
    run("test", () => backend.testAi(), (r) => {
      setTest(r);
      setS(r.status);
    });

  const relabel = () =>
    run("relabel", () => backend.relabelAi(), (r) => {
      setS(r);
      if (!r.relabel_started) notify(t("Сейчас разбирать нечего"));
    });

  const pending = s.pending ?? 0;
  const rel = s.relabel;

  return (
    <section className={`panel source-settings ai-key ${s.enabled ? "on" : "off"}`} id="ai-key">
      <h2>
        <KeyRound size={16} /> {t("ИИ (Gemini)")}
        <span className={`ai-key-badge ${s.enabled ? "on" : "off"}`}>{s.enabled ? t("подключён") : t("не подключён")}</span>
      </h2>
      {msg && (
        <p className={`ai-key-msg ${msg.error ? "error" : "ok"}`} role={msg.error ? "alert" : "status"}>
          {msg.text}
        </p>
      )}

      {!s.enabled && (
        <>
          <p>{t("Без ключа служба, тема и тон определяются по ключевым словам. С ключом это делает ИИ — точнее и с объяснением. Ключ бесплатный, перезапускать ничего не нужно.")}</p>
          <ol className="ai-key-steps">
            <li>
              <span>{t("Откройте Google AI Studio и войдите в Google-аккаунт.")}</span>
              <a className="button secondary ai-key-open" href={s.get_key_url} target="_blank" rel="noreferrer noopener">
                {t("Открыть AI Studio")} <ExternalLink size={14} />
              </a>
            </li>
            <li>{t("Нажмите «Create API key» и скопируйте ключ — он начинается с AIza.")}</li>
            <li>{t("Вставьте ключ сюда и нажмите «Подключить ИИ». Сервер проверит его у Google.")}</li>
          </ol>
          <KeyForm busy={busy === "save"} submitLabel="Подключить ИИ" onSubmit={save} />
          <p className="ai-key-note">{t("Ключ хранится только на этом сервере, на экране видны лишь последние 4 символа.")}</p>
        </>
      )}

      {s.enabled && (
        <>
          <p>
            {t("ИИ определяет службу, тему, тон и приоритет обращений.")} {t("Модели:")} {s.models.slice(0, 2).join(", ")}
            {(s.keys ?? 1) > 1 ? `. ${t("Запасные ключи включаются, когда у предыдущего кончается бесплатная квота.")}` : "."}
          </p>
          <ul className="ai-key-list">
            {(s.key_states ?? []).map((k, i) => (
              <li key={k.hint + i} className={`ai-key-state ${k.state}`}>
                <span className="dot" aria-hidden="true" />
                <strong>
                  {t("Ключ")} {i + 1} {k.hint}
                </strong>
                {k.origin && <em className="ai-key-origin">{t(ORIGIN[k.origin])}</em>}
                {k.removable && (
                  <button className="icon-button ai-key-remove" aria-label={`${t("Убрать ключ")} ${k.hint}`} title={t("Убрать ключ")} onClick={() => remove(k)} disabled={!!busy}>
                    <X size={15} />
                  </button>
                )}
                <span className="ai-key-state-text">{keyStateText(k)}</span>
              </li>
            ))}
          </ul>

          {(rel?.running || pending > 0) && (
            <div className="ai-key-relabel">
              <Sparkles size={17} />
              {rel?.running ? (
                <>
                  <span>
                    {t("ИИ переразмечает обращения:")} <b>{rel.done}</b> {t("из")} <b>{rel.total}</b>
                  </span>
                  <progress max={rel.total || 1} value={rel.done} />
                </>
              ) : (
                <>
                  <span>
                    {t("Разобрано по словам и ждёт ИИ:")} <b>{pending}</b>
                  </span>
                  <button className="button secondary" onClick={relabel} disabled={!!busy}>
                    {busy === "relabel" ? t("Запускаю…") : t("Разобрать ИИ сейчас")}
                  </button>
                </>
              )}
            </div>
          )}

          <div className="ai-key-actions">
            <button className="button primary" onClick={tryIt} disabled={!!busy}>
              <FlaskConical size={15} /> {busy === "test" ? t("ИИ думает…") : t("Проверить на примере")}
            </button>
            <button className="button secondary" onClick={check} disabled={!!busy}>
              <RefreshCw size={15} /> {busy === "check" ? t("Проверяю…") : t("Проверить ключи")}
            </button>
            {!adding && (
              <button className="text-button" onClick={() => setAdding(true)}>
                <Plus size={15} /> {t("Добавить запасной ключ")}
              </button>
            )}
          </div>

          {adding && (
            <div className="ai-key-add">
              <p>{t("Запасной ключ из другого Google-аккаунта удваивает бесплатный лимит запросов.")}</p>
              <KeyForm busy={busy === "save"} submitLabel="Добавить ключ" onSubmit={save} onCancel={() => setAdding(false)} />
            </div>
          )}

          {test && (
            <div className={`ai-key-test ${test.ok ? "ok" : "fail"}`} role="status">
              {test.ok ? (
                <>
                  <strong>
                    <CircleCheck size={16} /> {t("ИИ работает")} · {test.model}
                  </strong>
                  <p className="ai-key-sample">«{t(test.text)}»</p>
                  <dl>
                    <div><dt>{t("Служба")}</dt><dd>{t(test.department)}</dd></div>
                    {test.topic && <div><dt>{t("Тема")}</dt><dd>{test.topic}</dd></div>}
                    <div><dt>{t("Тип")}</dt><dd>{t(test.appeal_type)}</dd></div>
                    <div><dt>{t("Тон")}</dt><dd>{t(SENTIMENT[test.sentiment] ?? test.sentiment)}</dd></div>
                  </dl>
                  {test.explanation && <p>{test.explanation}</p>}
                </>
              ) : (
                <>
                  <strong>{t("ИИ сейчас не ответил")}</strong>
                  <p>{t("Возможно, кончилась бесплатная квота или нет связи с Google. Пока разбор идёт по словам, позже обращения переразметятся.")}</p>
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function KeyForm({ busy, submitLabel, onSubmit, onCancel }: { busy: boolean; submitLabel: string; onSubmit: (key: string, done: () => void) => void; onCancel?: () => void }) {
  const [key, setKey] = useState("");
  const [show, setShow] = useState(false);
  const clean = key.trim();
  const looksWrong = clean.length > 0 && !/^AIza/.test(clean.replace(/^GEMINI_API_KEY\s*=\s*["']?/i, ""));

  async function paste() {
    try {
      setKey((await navigator.clipboard.readText()).trim());
    } catch {
      /* браузер не дал доступ к буферу — вставьте вручную (Ctrl+V) */
    }
  }

  return (
    <form
      className="ai-key-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (clean.length >= 20) onSubmit(clean, () => setKey(""));
      }}
    >
      <div className="ai-key-input">
        <input
          type={show ? "text" : "password"}
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={t("Вставьте ключ: AIza…")}
          aria-label={t("Ключ Gemini")}
        />
        <button type="button" className="icon-button" onClick={() => setShow((v) => !v)} aria-label={show ? t("Скрыть ключ") : t("Показать ключ")} title={show ? t("Скрыть ключ") : t("Показать ключ")}>
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
        {"clipboard" in navigator && (
          <button type="button" className="icon-button" onClick={paste} aria-label={t("Вставить из буфера")} title={t("Вставить из буфера")}>
            <ClipboardPaste size={16} />
          </button>
        )}
      </div>
      <button className="button primary" type="submit" disabled={busy || clean.length < 20}>
        {busy ? t("Проверяю у Google…") : t(submitLabel)}
      </button>
      {onCancel && (
        <button type="button" className="text-button" onClick={onCancel}>
          {t("Отмена")}
        </button>
      )}
      {looksWrong && <small className="ai-key-warn">{t("Ключи Gemini обычно начинаются с AIza — проверьте, что скопировали ключ целиком.")}</small>}
    </form>
  );
}

function hhmm(ts: number) {
  return new Date(ts * 1000).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function keyStateText(k: AiKeyState) {
  switch (k.state) {
    case "invalid":
      return t("Google не принял ключ — замените его");
    case "quota":
      return `${t("кончилась бесплатная квота, работает следующий ключ; снова включится около")} ${k.until ? hhmm(k.until) : ""}`;
    case "partial":
      return `${t("часть моделей на паузе:")} ${k.paused_models.join(", ")}`;
    default:
      return k.last_ok ? `${t("работает, последний ответ в")} ${hhmm(k.last_ok)}` : t("готов к работе");
  }
}

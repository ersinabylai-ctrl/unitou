import { useState } from "react";
import { KeyRound } from "lucide-react";
import { t } from "../lib/i18n";
import type { AiKeyState, Backend } from "../lib/api";
import { useAsync } from "./ui";

// Подключение ИИ без правки файлов: администратор вставляет бесплатный ключ Gemini прямо на сайте.
export default function AiKeyPanel({ backend, notify, onChanged }: { backend: Backend; notify: (text: string) => void; onChanged: () => void }) {
  const [version, setVersion] = useState(0);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const res = useAsync(() => backend.aiSettings(), [backend, version]);
  const s = res.data;
  if (!s) return null;

  async function save() {
    setBusy(true);
    try {
      await backend.saveAiKey(key.trim());
      setKey("");
      notify(t("Ключ проверен и сохранён — ИИ включён"));
      setVersion((v) => v + 1);
      onChanged();
    } catch (e) {
      notify(e instanceof Error ? e.message : t("Не удалось сохранить"));
    } finally {
      setBusy(false);
    }
  }

  async function check() {
    setBusy(true);
    try {
      const r = await backend.checkAiKeys();
      const bad = (r.key_states ?? []).filter((k) => k.state === "invalid").length;
      notify(bad ? `${t("Google не принял ключей:")} ${bad}` : t("Все ключи работают"));
      setVersion((v) => v + 1);
    } catch (e) {
      notify(e instanceof Error ? e.message : t("Не удалось проверить"));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    try {
      await backend.removeAiKey();
      setVersion((v) => v + 1);
      onChanged();
    } catch (e) {
      notify(e instanceof Error ? e.message : t("Не удалось сохранить"));
    }
  }

  return (
    <section className={`panel source-settings ai-key ${s.enabled ? "on" : "off"}`}>
      <h2>
        <KeyRound size={16} /> {t("ИИ (Gemini)")} — {s.enabled ? t("подключён") : t("не подключён")}
      </h2>
      {s.enabled ? (
        <p>
          {s.source === "env" ? t("Ключ задан в настройках сервера.") : s.source === "file" ? t("Ключи из файла gemini_keys.txt.") : t("Ключ вставлен на сайте.")}{" "}
          {(s.keys ?? 1) > 1 ? `${t("Ключей:")} ${s.keys} (${t("запасные включаются, когда кончается квота")}) · ` : ""}
          {s.models.slice(0, 2).join(", ")}
        </p>
      ) : (
        <p>
          {t("Без ключа темы и тон определяются по ключевым словам. Чтобы включить ИИ, получите бесплатный ключ и вставьте его сюда — перезапускать ничего не нужно.")}{" "}
          <a href={s.get_key_url} target="_blank" rel="noreferrer noopener">
            aistudio.google.com/apikey
          </a>
        </p>
      )}
      {s.enabled && s.key_states && s.key_states.length > 0 && (
        <ul className="ai-key-list">
          {s.key_states.map((k, i) => (
            <li key={i} className={`ai-key-state ${k.state}`}>
              <span className="dot" aria-hidden="true" />
              <strong>
                {t("Ключ")} {i + 1} {k.hint}
              </strong>
              <span>{keyStateText(k)}</span>
            </li>
          ))}
        </ul>
      )}
      {s.enabled ? (
        <div className="ai-key-actions">
          <button className="button" onClick={check} disabled={busy}>
            {busy ? t("Проверяю…") : t("Проверить ключи")}
          </button>
          {s.source === "ui" && (
            <button className="text-button" onClick={remove}>
              {t("Отключить ключ")}
            </button>
          )}
        </div>
      ) : (
        <form
          className="add-source"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <input
            type="password"
            autoComplete="off"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder={t("Вставьте ключ Gemini")}
            aria-label={t("Ключ Gemini")}
          />
          <button className="button primary" type="submit" disabled={busy || key.trim().length < 20}>
            {busy ? t("Проверяю…") : t("Подключить ИИ")}
          </button>
        </form>
      )}
    </section>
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

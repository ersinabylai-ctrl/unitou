import { useState } from "react";
import { t } from "../lib/i18n";
import type { Backend } from "../lib/api";
import type { TaxonomyDepartment } from "../lib/types";
import { useAsync } from "./ui";

// Справочник подразделений и тематик (ТЗ 3.6): администратор добавляет ключевые слова, темы и ответственного.
export default function TaxonomyEditor({ backend, notify }: { backend: Backend; notify: (text: string) => void }) {
  const [version, setVersion] = useState(0);
  const res = useAsync(() => backend.taxonomy(), [backend, version]);
  const [open, setOpen] = useState<string | null>(null);
  if (!res.data?.departments.length) return null;
  const split = (v: string) => v.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);

  async function save(d: TaxonomyDepartment, form: HTMLFormElement) {
    const get = (name: string) => (form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement).value;
    try {
      await backend.updateTaxonomy(d.name, { keywords: split(get("keywords")), topics: split(get("topics")), responsible: get("responsible") });
      notify(t("Сохранено. Новые обращения будут распределяться с учётом этих слов."));
      setVersion((v) => v + 1);
      setOpen(null);
    } catch (e) {
      notify(e instanceof Error ? e.message : t("Не удалось сохранить"));
    }
  }

  return (
    <section className="panel source-settings">
      <h2>{t("Справочник подразделений")}</h2>
      <p>{t("Добавьте слова, по которым обращения попадают в нужный отдел, и ответственного сотрудника. Это помогает и правилам, и ИИ.")}</p>
      <div className="taxonomy-list">
        {res.data.departments.map((d) => (
          <div key={d.name} className={`taxonomy-row ${open === d.name ? "open" : ""}`}>
            <button className="taxonomy-head" onClick={() => setOpen(open === d.name ? null : d.name)} aria-expanded={open === d.name}>
              <strong>{t(d.name)}</strong>
              <small>
                {d.responsible ? `${t("Ответственный")}: ${d.responsible} · ` : ""}
                {d.keywords.length + d.custom_keywords.length} {t("ключевых слов")}
              </small>
            </button>
            {open === d.name && (
              <form
                className="taxonomy-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save(d, e.currentTarget);
                }}
              >
                <p className="fine-print">
                  {t("Темы")}: {d.topics.join(", ")}
                </p>
                <label>
                  {t("Ответственный")}
                  <input name="responsible" defaultValue={d.responsible} placeholder={t("например: служба общежитий, Иванова А.")} />
                </label>
                <label>
                  {t("Дополнительные ключевые слова")}
                  <textarea name="keywords" rows={2} defaultValue={d.custom_keywords.join(", ")} placeholder={t("через запятую: скамейк, урна, клумб")} />
                </label>
                <label>
                  {t("Дополнительные темы")}
                  <input name="topics" defaultValue={d.custom_topics.join(", ")} placeholder={t("через запятую")} />
                </label>
                <div className="reply-actions">
                  <button className="button primary" type="submit">
                    {t("Сохранить")}
                  </button>
                  <button className="text-button" type="button" onClick={() => setOpen(null)}>
                    {t("Отмена")}
                  </button>
                </div>
              </form>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

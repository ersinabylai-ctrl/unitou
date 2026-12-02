import { t } from "../lib/i18n";
import { ChevronRight } from "lucide-react";
import type { ApiItem } from "../lib/types";
import { Deadline, deptColor, Empty, fmtDate, Pill, priorityLabels, sentimentLabels, SourceIcon, statusKind } from "./ui";

export default function ItemTable({
  rows,
  compact = false,
  onOpen,
}: {
  rows: ApiItem[];
  compact?: boolean;
  onOpen: (id: string) => void;
}) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>{t("Обращение")}</th>
            <th>{t("Подразделение")}</th>
            <th>{t("Тональность")}</th>
            <th>{t("Статус")}</th>
            {!compact && <th>{t("Приоритет")}</th>}
            <th aria-label={t("Открыть")} />
          </tr>
        </thead>
        <tbody>
          {rows.map((item) => (
            <tr key={item.id} className={`row-prio-${item.priority}`}>
              <td>
                <button className="appeal-link" onClick={() => onOpen(item.id)}>
                  <span className="item-title">{item.text}</span>
                  <span className="item-meta">
                    <SourceIcon source={item.source_name} direct={item.is_direct} />
                    {item.source_name}
                    <span>·</span>
                    {fmtDate(item.published_at)}
                    <span className="language">{item.language}</span>
                    {item.location && <span className="meta-place">{item.location}</span>}
                    {item.needs_review && <span className="review-dot" title={t("Требует проверки")} />}
                  </span>
                </button>
              </td>
              <td>
                <span className="dept-tag" style={{ ["--dept" as string]: deptColor(item.department) }}>
                  <i className="dept-dot" />
                  {t(item.department)}
                </span>
              </td>
              <td>
                <Pill kind={item.sentiment}>{sentimentLabels[item.sentiment]}</Pill>
              </td>
              <td>
                <Pill kind={statusKind(item.status)}>{t(item.status)}</Pill>
                <Deadline item={item} />
              </td>
              {!compact && (
                <td>
                  <Pill kind={item.priority}>{priorityLabels[item.priority]}</Pill>
                </td>
              )}
              <td>
                <button className="icon-button" aria-label={`Открыть ${item.id}`} onClick={() => onOpen(item.id)}>
                  <ChevronRight size={17} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <Empty />}
    </div>
  );
}

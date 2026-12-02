import { useMemo } from "react";
import { AreaChart, Area } from "./charts/area-chart";
import { Grid } from "./charts/grid";
import { XAxis } from "./charts/x-axis";
import { ChartTooltip } from "./charts/tooltip";

export interface DayPoint {
  date: string; // YYYY-MM-DD по времени Казахстана
  total: number;
  negative: number;
}

export default function TrendChart({ days }: { days: DayPoint[] }) {
  const data = useMemo(
    () =>
      days.map((d) => ({
        date: new Date(`${d.date}T12:00:00Z`),
        total: d.total,
        negative: d.negative,
      })),
    [days],
  );
  const labels = data.map((d) =>
    new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(d.date),
  );
  if (!data.length || data.every((d) => !d.total))
    return (
      <div className="empty">
        <span>Нет данных за выбранный период</span>
      </div>
    );
  if (data.length === 1)
    return (
      <div className="empty">
        <strong>
          {data[0].total} обращений · {labels[0]}
        </strong>
        <span>Для графика динамики выберите период больше одного дня.</span>
      </div>
    );
  return (
    <div
      className="trend-chart"
      role="img"
      aria-label={`Динамика обращений: ${data.map((r, i) => `${labels[i]} — ${r.total}, негативных ${r.negative}`).join("; ")}`}
    >
      <AreaChart
        data={data}
        style={{ height: "100%", width: "100%" }}
        margin={{ top: 24, bottom: 35, left: 25, right: 25 }}
        animationDuration={0}
        yDomainTween={false}
      >
        <Grid horizontal numTicksRows={4} />
        <Area
          dataKey="total"
          stroke="var(--chart-1)"
          fill="var(--chart-1)"
          fillOpacity={0.13}
          strokeWidth={2.5}
          animate={false}
        />
        <Area
          dataKey="negative"
          stroke="var(--chart-2)"
          fill="var(--chart-2)"
          fillOpacity={0.05}
          strokeWidth={2}
          animate={false}
        />
        <XAxis numTicks={5} labels={labels} />
        <ChartTooltip
          dateLabels={labels}
          rows={(point) => [
            {
              color: "var(--chart-1)",
              label: "Все обращения",
              value: String(point.total),
            },
            {
              color: "var(--chart-2)",
              label: "Негативные",
              value: String(point.negative),
            },
          ]}
        />
      </AreaChart>
    </div>
  );
}

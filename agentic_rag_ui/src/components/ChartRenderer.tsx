import { Download } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ChartSpec } from "@/types/chat";

interface ChartRendererProps {
  chart: ChartSpec;
}

const FALLBACK_COLORS = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#8b5cf6",
  "#06b6d4",
];

function formatValue(
  raw: unknown,
  mode: ChartSpec["valueFormat"] = "number",
): string {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (Number.isNaN(num)) return String(raw ?? "");

  if (mode === "currency") {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: Math.abs(num) >= 100 ? 0 : 2,
    }).format(num);
  }
  if (mode === "percent") {
    return `${num.toFixed(1)}%`;
  }
  return new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 2,
  }).format(num);
}

function escapeCsvCell(value: unknown): string {
  const str = value == null ? "" : String(value);
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function ChartRenderer({ chart }: ChartRendererProps) {
  const formatMode = chart.valueFormat ?? "number";
  const series =
    chart.series.length > 0
      ? chart.series
      : [{ key: "value", label: "Value", color: FALLBACK_COLORS[0] }];

  const handleDownloadCsv = () => {
    if (!chart.data.length) return;
    const keys = Object.keys(chart.data[0]);
    const lines = [
      keys.map(escapeCsvCell).join(","),
      ...chart.data.map((row) =>
        keys.map((k) => escapeCsvCell(row[k])).join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${chart.title.toLowerCase().replace(/[^a-z0-9]+/g, "_") || "chart_data"}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 shadow-xs">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="truncate text-sm font-semibold text-[var(--text-primary)]">
            {chart.title}
          </h4>
          {chart.subtitle && (
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {chart.subtitle}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={handleDownloadCsv}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          title="Download chart data as CSV"
        >
          <Download className="h-3 w-3" />
          <span>CSV</span>
        </button>
      </div>

      <div className="h-72 w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          {chart.type === "pie" ? (
            <PieChart>
              <Pie
                data={chart.data}
                dataKey={series[0].key}
                nameKey={chart.xKey}
                cx="50%"
                cy="50%"
                innerRadius={52}
                outerRadius={96}
                paddingAngle={2}
              >
                {chart.data.map((_, idx) => (
                  <Cell
                    key={`cell-${idx}`}
                    fill={
                      FALLBACK_COLORS[idx % FALLBACK_COLORS.length]
                    }
                  />
                ))}
              </Pie>
              <Tooltip
                formatter={(val) => formatValue(val, formatMode)}
                contentStyle={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border-strong)",
                  borderRadius: "10px",
                  fontSize: "12px",
                  color: "var(--text-primary)",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "12px" }} />
            </PieChart>
          ) : chart.type === "line" ? (
            <LineChart
              data={chart.data}
              margin={{ top: 8, right: 16, left: 4, bottom: 8 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--border-subtle)"
              />
              <XAxis
                dataKey={chart.xKey}
                tick={{ fill: "var(--text-secondary)", fontSize: 11 }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: "var(--text-secondary)", fontSize: 11 }}
                tickLine={false}
                tickFormatter={(v) => formatValue(v, formatMode)}
                width={72}
              />
              <Tooltip
                formatter={(val) => formatValue(val, formatMode)}
                contentStyle={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border-strong)",
                  borderRadius: "10px",
                  fontSize: "12px",
                  color: "var(--text-primary)",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "12px" }} />
              {series.map((s, idx) => (
                <Line
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={s.color || FALLBACK_COLORS[idx % FALLBACK_COLORS.length]}
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                  activeDot={{ r: 5 }}
                />
              ))}
            </LineChart>
          ) : chart.type === "area" ? (
            <AreaChart
              data={chart.data}
              margin={{ top: 8, right: 16, left: 4, bottom: 8 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--border-subtle)"
              />
              <XAxis
                dataKey={chart.xKey}
                tick={{ fill: "var(--text-secondary)", fontSize: 11 }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: "var(--text-secondary)", fontSize: 11 }}
                tickLine={false}
                tickFormatter={(v) => formatValue(v, formatMode)}
                width={72}
              />
              <Tooltip
                formatter={(val) => formatValue(val, formatMode)}
                contentStyle={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border-strong)",
                  borderRadius: "10px",
                  fontSize: "12px",
                  color: "var(--text-primary)",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "12px" }} />
              {series.map((s, idx) => {
                const color =
                  s.color || FALLBACK_COLORS[idx % FALLBACK_COLORS.length];
                return (
                  <Area
                    key={s.key}
                    type="monotone"
                    dataKey={s.key}
                    name={s.label}
                    stroke={color}
                    fill={color}
                    fillOpacity={0.18}
                    strokeWidth={2}
                  />
                );
              })}
            </AreaChart>
          ) : (
            <BarChart
              data={chart.data}
              margin={{ top: 8, right: 16, left: 4, bottom: 8 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--border-subtle)"
              />
              <XAxis
                dataKey={chart.xKey}
                tick={{ fill: "var(--text-secondary)", fontSize: 11 }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: "var(--text-secondary)", fontSize: 11 }}
                tickLine={false}
                tickFormatter={(v) => formatValue(v, formatMode)}
                width={72}
              />
              <Tooltip
                formatter={(val) => formatValue(val, formatMode)}
                contentStyle={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border-strong)",
                  borderRadius: "10px",
                  fontSize: "12px",
                  color: "var(--text-primary)",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "12px" }} />
              {series.map((s, idx) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  fill={s.color || FALLBACK_COLORS[idx % FALLBACK_COLORS.length]}
                  radius={[6, 6, 0, 0]}
                />
              ))}
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}

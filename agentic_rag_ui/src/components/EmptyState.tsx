import { BarChart3, Database, FileText, TrendingUp } from "lucide-react";

interface EmptyStateProps {
  onSelectPrompt: (prompt: string) => void;
  activeConnectionName?: string;
}

const STARTER_PROMPTS = [
  {
    icon: Database,
    title: "Explore database schema",
    description: "Inspect available tables, relationships, and row counts",
    prompt:
      "List all tables in the connected database, summarize what each table stores, and show their key columns.",
  },
  {
    icon: BarChart3,
    title: "Revenue by category (Chart)",
    description: "Analyze completed revenue & profit margin with a bar chart",
    prompt:
      "Show total revenue and profit by product category for completed orders, include a bar chart and summary table.",
  },
  {
    icon: TrendingUp,
    title: "Monthly revenue trend",
    description: "Plot month-over-month sales growth with an area chart",
    prompt:
      "Calculate monthly completed order revenue over time, compute month-over-month percentage growth, and plot a line chart.",
  },
  {
    icon: FileText,
    title: "Generate executive .docx report",
    description: "Create a downloadable Word report with KPIs and SQL queries",
    prompt:
      "Perform an end-to-end business performance analysis (top customers, top products, regional revenue breakdown), show a chart, and generate a downloadable .docx executive report.",
  },
];

export function EmptyState({
  onSelectPrompt,
  activeConnectionName,
}: EmptyStateProps) {
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col items-center justify-center px-4 py-10">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)] text-[var(--accent)] shadow-sm">
        <BarChart3 className="h-6 w-6" />
      </div>

      <h1 className="text-center text-2xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-3xl">
        Data Analytics Agent
      </h1>
      <p className="mt-2 max-w-lg text-center text-sm leading-relaxed text-[var(--text-secondary)]">
        Ask questions in plain English against{" "}
        <span className="font-medium text-[var(--text-primary)]">
          {activeConnectionName || "your selected database"}
        </span>
        . Generate interactive charts, inspect SQL, and export Word reports.
      </p>

      <div className="mt-8 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
        {STARTER_PROMPTS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.title}
              type="button"
              onClick={() => onSelectPrompt(item.prompt)}
              className="group flex flex-col items-start gap-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-left transition hover:border-[var(--accent)]/50 hover:bg-[var(--bg-hover)]"
            >
              <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                <Icon className="h-4 w-4 text-[var(--accent)] transition-transform group-hover:scale-110" />
                <span>{item.title}</span>
              </div>
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                {item.description}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
}

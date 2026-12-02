import { BookOpen, Code2, Cpu, Sparkles } from "lucide-react";

interface EmptyStateProps {
  onSelectPrompt: (prompt: string) => void;
}

const STARTER_PROMPTS = [
  {
    icon: Sparkles,
    title: "Explore capabilities",
    description: "Understand what this assistant can help you with today",
    prompt: "What can you help me with, and how should I structure my questions?",
  },
  {
    icon: BookOpen,
    title: "Summarize a concept",
    description: "Break down complex topics into clear, structured notes",
    prompt:
      "Explain how Retrieval-Augmented Generation (RAG) differs from standard LLM prompting in 4 concise bullet points.",
  },
  {
    icon: Code2,
    title: "Write or review code",
    description: "Generate clean snippets, debug issues, or refactor logic",
    prompt:
      "Write a clean Python async context manager example with type hints and error handling.",
  },
  {
    icon: Cpu,
    title: "Agentic reasoning",
    description: "Walk through multi-step analysis and architecture decisions",
    prompt:
      "Design a step-by-step checklist for evaluating an agentic RAG pipeline in production.",
  },
];

export function EmptyState({ onSelectPrompt }: EmptyStateProps) {
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col items-center justify-center px-4 py-10">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent-soft)] text-[var(--accent)] shadow-sm">
        <Sparkles className="h-6 w-6" />
      </div>

      <h1 className="text-center text-2xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-3xl">
        Agentic RAG Assistant
      </h1>
      <p className="mt-2 max-w-lg text-center text-sm leading-relaxed text-[var(--text-secondary)]">
        Start a new conversation thread. Context is preserved per thread on the
        backend so you can ask follow-ups naturally.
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

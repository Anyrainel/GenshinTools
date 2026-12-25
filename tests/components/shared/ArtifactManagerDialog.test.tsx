import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { JobResultSummary } from "@/components/shared/ArtifactManagerDialog";
import type { I18n } from "@/i18n/types";

const t = {
  ui: (key: string) => key,
  format: (key: string, ...args: string[]) => [key, ...args].join(" "),
} as I18n;

it.each([
  [625, 0],
  [477, 0],
  [97, 0],
  [3, 2],
  [2, 2],
])("reports %i requested and %i applied", (total, success) => {
  const ids = Array.from({ length: total }, (_, i) => `lock:${i}`);
  const { container } = render(
    <JobResultSummary
      input={{
        type: "manage",
        payload: {
          request: { lock: [], unlock: [] },
          lockIds: ids,
          unlockIds: [],
        },
      }}
      result={{
        summary: {
          total,
          success,
          errors: total - success,
          already_correct: 0,
          not_found: 0,
          aborted: 0,
        },
        results: ids.map((id, i) =>
          i < success
            ? { id, status: "success" }
            : {
                id,
                status: "skipped",
                message: "Scroll unverified\n\nMore details",
              }
        ),
      }}
      t={t}
      snapshot={null}
      onApplySync={vi.fn()}
      onSkipSync={vi.fn()}
    />
  );
  if (total === success) {
    expect(screen.getByText(`manager.completed ${total}`)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  } else {
    expect(screen.getByRole("alert")).toHaveTextContent("Scroll unverified");
    expect(screen.getByRole("alert")).toHaveTextContent("manager.verifyLocks");
    expect(
      screen.getByText(`manager.incomplete ${success} ${total}`)
    ).toBeInTheDocument();
    expect(container.querySelector(".lucide-circle-check-big")).toBeNull();
    expect(container.querySelector("details")).toHaveTextContent(
      "More details"
    );
  }
});

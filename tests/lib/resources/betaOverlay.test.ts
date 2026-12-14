import { describe, expect, it, vi } from "vitest";
import { withBetaOverlay } from "@/lib/resources/cache";

describe("explicit released preview enhancements", () => {
  const released = async () => ({ enhanced: 1, stale: 2, missingPreview: 3 });
  const preview = vi.fn(async () => ({
    enhanced: 10,
    stale: 20,
    newEntity: 30,
  }));

  it("only replaces explicitly listed IDs when preview data is enabled", async () => {
    const load = withBetaOverlay<Record<string, number>>(
      released,
      preview,
      () => true,
      ["enhanced"]
    );
    expect(await load()).toEqual({
      enhanced: 10,
      stale: 2,
      missingPreview: 3,
      newEntity: 30,
    });
    expect(
      await withBetaOverlay<Record<string, number>>(
        released,
        preview,
        () => true
      )()
    ).toEqual({ enhanced: 1, stale: 2, missingPreview: 3, newEntity: 30 });
  });

  it("uses released data without fetching preview when disabled", async () => {
    preview.mockClear();
    const load = withBetaOverlay<Record<string, number>>(
      released,
      preview,
      () => false,
      ["enhanced"]
    );
    expect(await load()).toEqual(await released());
    expect(preview).not.toHaveBeenCalled();
  });

  it("fails explicitly if declared enhancements cannot be loaded", async () => {
    const failed = withBetaOverlay<Record<string, number>>(
      released,
      async () => {
        throw new Error("missing preview");
      },
      () => true,
      ["enhanced"]
    );
    await expect(failed()).rejects.toThrow(
      "Preview enhancements could not be loaded"
    );
    const incomplete = withBetaOverlay<Record<string, number>>(
      released,
      preview,
      () => true,
      ["missingPreview"]
    );
    await expect(incomplete()).rejects.toThrow(
      "Missing declared preview enhancement"
    );
  });
});

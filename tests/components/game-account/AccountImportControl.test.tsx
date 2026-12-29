import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountImportControl } from "@/components/game-account/AccountImportControl";
import type { ControlHandle } from "@/components/shared/controlHandle";
import type { GOODData } from "@/providers/scanner/formats/goodConversion";

// Mock dependencies
vi.mock("@/contexts/LanguageContext", () => ({
  useLanguage: () => ({
    t: {
      ui: (key: string) => key,
      format: (key: string, ...args: unknown[]) =>
        args.length ? `${key}(${args.join(",")})` : key,
    },
  }),
}));

afterEach(() => {
  localStorage.clear();
});

const TestWrapper = ({
  onLocalImport = vi.fn(),
  onUidImport = vi.fn().mockResolvedValue(undefined),
  onHoyolabImport = vi.fn().mockResolvedValue(undefined),
}: {
  onLocalImport?: (data: GOODData, uid: string) => void;
  onUidImport?: (uid: string, clear: boolean) => Promise<void>;
  onHoyolabImport?: (
    uid: string,
    credentials: {
      ltuidV2: string;
      ltmidV2: string;
      ltokenV2: string;
    },
    clear: boolean
  ) => Promise<void>;
}) => {
  const ref = useRef<ControlHandle>(null);

  useEffect(() => {
    // Open on mount for simplicity in testing content
    ref.current?.open();
  }, []);

  return (
    <AccountImportControl
      ref={ref}
      onLocalImport={onLocalImport}
      onUidImport={onUidImport}
      onHoyolabImport={onHoyolabImport}
    />
  );
};

describe("AccountImportControl", () => {
  it("defaults to JSON and switches one method at a time without losing UID input", () => {
    render(<TestWrapper />);
    const file = screen.getByRole("button", { name: /import.goodTitle/ });
    const uid = screen.getByRole("button", { name: /import.uidTitle/ });
    const hoyolab = screen.getByRole("button", { name: /import.hoyolabTitle/ });
    expect(file).toHaveAttribute("aria-expanded", "true");
    expect(uid).toHaveAttribute("aria-expanded", "false");
    expect(hoyolab).toHaveAttribute("aria-expanded", "false");
    expect(
      screen
        .getAllByRole("button")
        .filter((button) => button.hasAttribute("aria-expanded"))
    ).toEqual([file, uid, hoyolab]);
    fireEvent.click(uid);
    expect(file).toHaveAttribute("aria-expanded", "false");
    fireEvent.change(screen.getByPlaceholderText("import.uidPlaceholder"), {
      target: { value: "123456789" },
    });
    fireEvent.click(hoyolab);
    expect(uid).toHaveAttribute("aria-expanded", "false");
    expect(hoyolab).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(uid);
    expect(screen.getByPlaceholderText("import.uidPlaceholder")).toHaveValue(
      "123456789"
    );
    fireEvent.click(uid);
    expect(uid).toHaveAttribute("aria-expanded", "true");
  });

  it("renders dialog content when opened", async () => {
    render(<TestWrapper />);
    await waitFor(() => {
      expect(screen.getByText("import.titleAccountData")).toBeInTheDocument();
    });
  });

  it("renders GOOD and UID import cards", async () => {
    render(<TestWrapper />);
    await waitFor(() => {
      // goodTitle appears twice (h3 + sr-only description), use getAllByText
      expect(screen.getAllByText("import.goodTitle").length).toBeGreaterThan(0);
      expect(screen.getByText("import.uidTitle")).toBeInTheDocument();
    });
  });

  it("links scanner downloads to the single product page", async () => {
    render(<TestWrapper />);
    await waitFor(() => {
      expect(
        screen.getByRole("link", { name: "scannerDownload.menu" })
      ).toHaveAttribute("href", "/download-scanner");
    });
    expect(
      screen
        .getAllByRole("link")
        .some((link) =>
          /\.exe|\/good\/.*\.json|github.com\/Anyrainel\/GGScanner/.test(
            link.getAttribute("href") ?? ""
          )
        )
    ).toBe(false);
  });

  it.each([
    ["123456789", "123456789"],
    ["1800000000", "1800000000"],
    [" 123456789 ", "123456789"],
    [" 1800000000 ", "1800000000"],
  ])(
    "submits Enka UID %j without surrounding whitespace",
    async (input, uid) => {
      const onUidImport = vi.fn().mockResolvedValue(undefined);
      render(<TestWrapper onUidImport={onUidImport} />);
      fireEvent.click(screen.getByRole("button", { name: /import.uidTitle/ }));
      fireEvent.change(screen.getByPlaceholderText("import.uidPlaceholder"), {
        target: { value: input },
      });
      fireEvent.click(screen.getByRole("button", { name: "import.action" }));

      await waitFor(() => expect(onUidImport).toHaveBeenCalledWith(uid, false));
    }
  );

  it.each([
    "12345678",
    "12345678901",
    "12345678a",
    "12345 6789",
    "１２３４５６７８９",
    "123456789/details",
  ])("blocks Enka UID %j on click and Enter", (value) => {
    const onUidImport = vi.fn();
    render(<TestWrapper onUidImport={onUidImport} />);
    fireEvent.click(screen.getByRole("button", { name: /import.uidTitle/ }));
    const input = screen.getByPlaceholderText("import.uidPlaceholder");
    fireEvent.change(input, { target: { value } });
    const submit = screen.getByRole("button", { name: "import.action" });
    expect(screen.getByText("import.uidInvalid")).toBeInTheDocument();
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onUidImport).not.toHaveBeenCalled();
  });

  it("handles UID import error", async () => {
    const onUidImport = vi.fn().mockRejectedValue(new Error("Network Error"));
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    try {
      render(<TestWrapper onUidImport={onUidImport} />);

      fireEvent.click(screen.getByRole("button", { name: /import.uidTitle/ }));

      await waitFor(() => {
        expect(
          screen.getAllByPlaceholderText("import.uidPlaceholder").length
        ).toBeGreaterThan(0);
      });

      // First UID input belongs to the Enka/GOOD card; second belongs to hoyolab.
      const input = screen.getAllByPlaceholderText("import.uidPlaceholder")[0];
      fireEvent.change(input, { target: { value: "123456789" } });

      const importBtn = screen.getAllByRole("button", {
        name: "import.action",
      })[0];
      fireEvent.click(importBtn);

      await waitFor(() => {
        expect(screen.getByText("Network Error")).toBeInTheDocument();
      });
      expect(consoleError).toHaveBeenCalledWith(
        "UID Import failed",
        expect.any(Error)
      );
    } finally {
      consoleError.mockRestore();
    }
  });

  it("assembles CN HoYoLAB import with v2 LToken cookie fields", async () => {
    const onHoyolabImport = vi.fn().mockResolvedValue(undefined);
    render(<TestWrapper onHoyolabImport={onHoyolabImport} />);

    fireEvent.click(
      screen.getByRole("button", { name: /import.hoyolabTitle/ })
    );

    await waitFor(() => {
      expect(
        screen.getAllByPlaceholderText("import.uidPlaceholder").length
      ).toBeGreaterThan(0);
    });

    fireEvent.change(screen.getByPlaceholderText("import.uidPlaceholder"), {
      target: { value: "338699543" },
    });

    await waitFor(() => {
      expect(screen.getByPlaceholderText("ltuid_v2")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText("ltuid_v2"), {
      target: { value: "123456789" },
    });
    fireEvent.change(screen.getByPlaceholderText("ltmid_v2"), {
      target: { value: "mid-value" },
    });
    fireEvent.change(screen.getByPlaceholderText("ltoken_v2"), {
      target: { value: "token-value" },
    });

    fireEvent.click(screen.getByRole("button", { name: "import.action" }));

    expect(onHoyolabImport).toHaveBeenCalledWith(
      "338699543",
      {
        ltuidV2: "123456789",
        ltmidV2: "mid-value",
        ltokenV2: "token-value",
      },
      false
    );
  });

  it("clears one-use credentials even after a failed import", async () => {
    const onHoyolabImport = vi.fn().mockRejectedValue(new Error("offline"));
    render(<TestWrapper onHoyolabImport={onHoyolabImport} />);

    fireEvent.click(
      screen.getByRole("button", { name: /import.hoyolabTitle/ })
    );

    await waitFor(() => {
      expect(
        screen.getAllByPlaceholderText("import.uidPlaceholder").length
      ).toBeGreaterThan(0);
    });

    fireEvent.change(screen.getByPlaceholderText("import.uidPlaceholder"), {
      target: { value: "338699543" },
    });

    await waitFor(() => {
      expect(screen.getByPlaceholderText("ltuid_v2")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText("ltuid_v2"), {
      target: { value: "123456789" },
    });
    fireEvent.change(screen.getByPlaceholderText("ltmid_v2"), {
      target: { value: "mid-value" },
    });
    fireEvent.change(screen.getByPlaceholderText("ltoken_v2"), {
      target: { value: "token-value" },
    });

    fireEvent.click(screen.getByRole("button", { name: "import.action" }));

    await waitFor(() =>
      expect(screen.getByPlaceholderText("ltoken_v2")).toHaveValue("")
    );
    for (const key of ["ltuid_v2", "ltmid_v2", "ltoken_v2"]) {
      expect(screen.getByPlaceholderText(key)).toHaveValue("");
      expect(localStorage.getItem(`gg_hoyolab_${key}`)).toBeNull();
    }
  });
  it.each([
    ["800000000", "800000000"],
    [" 1800000000 ", "1800000000"],
  ])("submits global HoYoLAB UID %j", async (input, uid) => {
    const onHoyolabImport = vi.fn().mockResolvedValue(undefined);
    render(<TestWrapper onHoyolabImport={onHoyolabImport} />);

    fireEvent.click(
      screen.getByRole("button", { name: /import.hoyolabTitle/ })
    );

    await waitFor(() => {
      expect(
        screen.getAllByPlaceholderText("import.uidPlaceholder").length
      ).toBeGreaterThan(0);
    });

    fireEvent.change(screen.getByPlaceholderText("import.uidPlaceholder"), {
      target: { value: input },
    });

    await waitFor(() => {
      expect(screen.getByPlaceholderText("ltuid_v2")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText("ltuid_v2"), {
      target: { value: "123456789" },
    });
    fireEvent.change(screen.getByPlaceholderText("ltmid_v2"), {
      target: { value: "mid-value" },
    });
    fireEvent.change(screen.getByPlaceholderText("ltoken_v2"), {
      target: { value: "token-value" },
    });

    fireEvent.click(screen.getByRole("button", { name: "import.action" }));

    await waitFor(() =>
      expect(onHoyolabImport).toHaveBeenCalledWith(
        uid,
        {
          ltuidV2: "123456789",
          ltmidV2: "mid-value",
          ltokenV2: "token-value",
        },
        false
      )
    );
  });

  describe("format validation", () => {
    function uploadFile(input: HTMLInputElement, content: string) {
      const file = new File([content], "test.json", {
        type: "application/json",
      });
      fireEvent.change(input, { target: { files: [file] } });
    }

    function getFileInput() {
      return document.querySelector<HTMLInputElement>('input[type="file"]')!;
    }

    it("rejects non-GOOD format file", async () => {
      const onLocalImport = vi.fn();
      render(<TestWrapper onLocalImport={onLocalImport} />);

      await waitFor(() => {
        expect(screen.getAllByText("import.goodTitle").length).toBeGreaterThan(
          0
        );
      });

      const input = getFileInput();
      const badContent = JSON.stringify({
        version: "1",
        flower: [],
        feather: [],
      });
      uploadFile(input, badContent);

      await waitFor(() => {
        expect(screen.getByText("import.wrongFormat")).toBeInTheDocument();
      });
      expect(onLocalImport).not.toHaveBeenCalled();
    });

    it("allows GOOD format file", async () => {
      const onLocalImport = vi.fn();
      render(<TestWrapper onLocalImport={onLocalImport} />);

      await waitFor(() => {
        expect(screen.getAllByText("import.goodTitle").length).toBeGreaterThan(
          0
        );
      });

      const input = getFileInput();
      const goodContent = JSON.stringify({
        format: "GOOD",
        version: 1,
        source: "Test",
        characters: [],
      });
      uploadFile(input, goodContent);

      await waitFor(() => {
        expect(onLocalImport).toHaveBeenCalledWith(
          expect.objectContaining({ format: "GOOD" }),
          "",
          { keepFourStarOfFiveStarSets: false }
        );
      });
    });
    it("passes the opt-in to retain four-star copies", async () => {
      const onLocalImport = vi.fn();
      render(<TestWrapper onLocalImport={onLocalImport} />);
      const option = screen.getByRole("checkbox", {
        name: "import.keepFourStarOfFiveStarSets",
      });
      expect(option).not.toBeChecked();
      fireEvent.click(option);
      uploadFile(
        getFileInput(),
        JSON.stringify({ format: "GOOD", version: 3, source: "GGScanner" })
      );
      await waitFor(() =>
        expect(onLocalImport).toHaveBeenCalledWith(
          expect.objectContaining({ format: "GOOD" }),
          "",
          { keepFourStarOfFiveStarSets: true }
        )
      );
    });
  });
});

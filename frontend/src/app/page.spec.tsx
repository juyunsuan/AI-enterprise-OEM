import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_HOMEPAGE, type HomepageSettings } from "@enterprise/contracts";
import HomePage from "./page";

const mocks = vi.hoisted(() => ({
  view: vi.fn(),
}));

vi.mock("@/api/homepage", () => ({
  homepageApi: {
    view: (...args: unknown[]) => mocks.view(...args),
  },
}));

function viewOf(overrides: Partial<HomepageSettings> = {}): HomepageSettings {
  return { ...DEFAULT_HOMEPAGE, ...overrides };
}

const customView = (uploaded: boolean) =>
  viewOf({
    mode: "custom",
    customSite: {
      uploaded,
      fileName: uploaded ? "site.zip" : "",
      uploadedAt: uploaded ? "2026-12-25T00:00:00.000Z" : "",
      fileCount: uploaded ? 3 : 0,
      entry: "index.html",
    },
  });

describe("官网首页 HomePage", () => {
  const originalReplace = window.location.replace;
  let replaceSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mocks.view.mockReset();
    replaceSpy = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, replace: replaceSpy },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, replace: originalReplace },
    });
  });

  it("本站动态生成首页（builtin）：渲染内置落地页，不跳转", async () => {
    mocks.view.mockResolvedValue(viewOf({ mode: "builtin" }));
    render(<HomePage />);
    await waitFor(() => expect(mocks.view).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByRole("heading", { level: 1 }),
    ).toBeTruthy();
    expect(screen.getAllByText("免费注册").length).toBeGreaterThan(0);
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it("自定义html官网（custom 且已上传 zip）：自动打开自定义官网，不渲染内置首页", async () => {
    mocks.view.mockResolvedValue(customView(true));
    render(<HomePage />);
    await waitFor(() =>
      expect(replaceSpy).toHaveBeenCalledWith("/api/public/homepage-site/"),
    );
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });

  it("自定义html官网（custom 但尚未上传 zip）：不跳转，回落到内置首页", async () => {
    mocks.view.mockResolvedValue(customView(false));
    render(<HomePage />);
    await waitFor(() => expect(mocks.view).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    expect(replaceSpy).not.toHaveBeenCalled();
  });
});

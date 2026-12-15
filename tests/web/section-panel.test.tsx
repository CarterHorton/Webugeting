// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { monogram, SectionPanel, type PanelSection } from "../../web/src/components/SectionPanel";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

let mounts = 0;
function Counted({ text }: { text: string }) {
  mounts++;
  return <p>{text}</p>;
}

function Where() {
  return <output aria-label="search">{useLocation().search}</output>;
}

const sections: PanelSection[] = [
  { id: "overview", label: "Overview", content: <Counted text="Overview body" /> },
  { id: "log", label: "Log spending", content: <Counted text="Log body" /> },
  { id: "categories", label: "Your categories", content: <Counted text="Categories body" /> },
];

function renderAt(path: string, props: Partial<Parameters<typeof SectionPanel>[0]> = {}) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/page" element={<><SectionPanel label="Page sections" sections={sections} {...props} /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("SectionPanel", () => {
  it("shows only the chosen section, so the others load nothing", () => {
    mounts = 0;
    renderAt("/page");
    expect(screen.getByText("Overview body")).toBeTruthy();
    expect(screen.queryByText("Log body")).toBeNull();
    expect(mounts).toBe(1);
    expect(screen.getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBe("page");
  });

  it("keeps the choice in the URL, and falls back for an unknown one", () => {
    renderAt("/page?section=log");
    expect(screen.getByText("Log body")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Your categories" }));
    expect(screen.getByText("Categories body")).toBeTruthy();
    expect(screen.getByLabelText("search").textContent).toBe("?section=categories");
    cleanup();
    renderAt("/page?section=nope", { defaultId: "log" });
    expect(screen.getByText("Log body")).toBeTruthy();
  });

  it("keeps other query values and can use another parameter name", () => {
    renderAt("/page?linked=google&tab=log", { param: "tab" });
    expect(screen.getByText("Log body")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Overview" }));
    expect(screen.getByLabelText("search").textContent).toBe("?linked=google&tab=overview");
  });

  it("collapses to a strip and remembers it on this device", () => {
    const { container } = renderAt("/page");
    const toggle = screen.getByRole("button", { name: /collapse/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(container.querySelector(".panel-layout")?.classList.contains("collapsed")).toBe(true);
    expect(localStorage.getItem("wb-panel-collapsed")).toBe("1");
    // Links keep their names when only the monograms show.
    expect(screen.getByRole("link", { name: "Log spending" })).toBeTruthy();
    cleanup();
    const again = renderAt("/page");
    expect(again.container.querySelector(".panel-layout")?.classList.contains("collapsed")).toBe(true);
  });

  it("opens as a drawer on phones and closes after picking a section", () => {
    const { container } = renderAt("/page");
    fireEvent.click(screen.getByRole("button", { name: /Overview/, expanded: false }));
    expect(container.querySelector(".section-panel")?.classList.contains("open")).toBe(true);
    fireEvent.click(screen.getByRole("link", { name: "Log spending" }));
    expect(container.querySelector(".section-panel")?.classList.contains("open")).toBe(false);
  });

  it("makes short monograms for the collapsed strip", () => {
    expect(monogram("Log spending")).toBe("LS");
    expect(monogram("Overview")).toBe("Ov");
    expect(monogram("Requests (2)")).toBe("Re");
    expect(monogram("Nothing to log?")).toBe("NT");
  });
});

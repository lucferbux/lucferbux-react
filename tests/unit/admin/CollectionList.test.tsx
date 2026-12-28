import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import CollectionList from "@/components/admin/CollectionList";
import { SCHEMAS } from "@/data/schema";
import { renderWithProviders } from "../../helpers/render";

const rows = Array.from({ length: 25 }, (_, i) => ({
  id: `row-${i}`,
  title: { en: i === 24 ? "Canción" : `Entry ${i}`, es: `Entrada ${i}` },
}));

const setup = (data = rows) =>
  renderWithProviders(
    <CollectionList
      schema={SCHEMAS.news}
      rows={data}
      onCreate={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
    />
  );
const visible = () => screen.queryAllByRole("listitem").length;

describe("CollectionList", () => {
  it("pages twenty rows at a time", async () => {
    setup();
    expect(visible()).toBe(20);
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(visible()).toBe(5);
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(visible()).toBe(20);
  });

  it("searches every page, ignoring accents and case", async () => {
    setup();
    const search = screen.getByRole("searchbox");
    await userEvent.type(search, "CANCION");
    expect(visible()).toBe(1);
    await userEvent.type(search, "zzz");
    expect(screen.getByText(/No entries match/)).toBeInTheDocument();
  });

  it("says when the collection is empty", () => {
    setup([]);
    expect(screen.getByText("Nothing here yet.")).toBeInTheDocument();
  });
});

import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { onSnapshot } = vi.hoisted(() => ({ onSnapshot: vi.fn() }));
vi.mock("firebase/firestore", () => ({
  collection: vi.fn(),
  query: vi.fn(),
  onSnapshot,
  orderBy: vi.fn(),
  where: vi.fn(),
  limit: vi.fn(),
}));
vi.mock("@/firebase", () => ({ db: {}, app: {} }));

import TeachingPage from "@/pages/TeachingPage";
import { renderWithProviders } from "../helpers/render";

const course = {
  title: { en: "Modern JS", es: "JS moderno" },
  description: { en: "A course", es: "Un curso" },
  institution: { en: "School", es: "Escuela" },
  period: "2024",
  icon: "code",
  importance: 1,
  tags: ["js"],
  siteUrl: "https://example.com/course",
  links: [{ label: "Bad", url: "javascript:alert(1)" }],
};

function show(...docs: object[]) {
  onSnapshot.mockImplementation((_q, next: (s: unknown) => void) => {
    next({ docs: docs.map((d, i) => ({ id: `${i}`, data: () => d })) });
    return vi.fn();
  });
}

describe("TeachingPage", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows a course in the reader's language, linked to its site", () => {
    show(course);
    renderWithProviders(<TeachingPage />, { locale: "es", route: "/es" });
    expect(screen.getByRole("link", { name: "JS moderno" })).toHaveAttribute(
      "href",
      "https://example.com/course"
    );
    expect(screen.getByText(/Escuela · 2024/)).toBeInTheDocument();
  });

  it("never renders a javascript: link from the database", () => {
    show(course);
    renderWithProviders(<TeachingPage />);
    expect(screen.getByText("Bad").closest("a")).not.toHaveAttribute("href");
  });

  it("renders a course with no links as plain text", () => {
    show({ ...course, siteUrl: undefined, links: undefined, tags: undefined });
    renderWithProviders(<TeachingPage />);
    expect(screen.getByText("Modern JS").closest("a")).toBeNull();
  });

  it("shows the error state", () => {
    onSnapshot.mockImplementation((_q, _next, fail: (e: Error) => void) => {
      fail(new Error("denied"));
      return vi.fn();
    });
    renderWithProviders(<TeachingPage />);
    expect(screen.getByText(/failed to load/i)).toBeInTheDocument();
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";

// Mock firebase/firestore
const { mockOnSnapshot } = vi.hoisted(() => ({
  mockOnSnapshot: vi.fn(),
}));
vi.mock("firebase/firestore", () => ({
  collection: vi.fn(),
  query: vi.fn(),
  onSnapshot: mockOnSnapshot,
  orderBy: vi.fn(),
  where: vi.fn(),
  limit: vi.fn(),
  Timestamp: {
    now: () => ({ seconds: Date.now() / 1000, nanoseconds: 0 }),
  },
}));

vi.mock("@/firebase", () => ({
  db: {},
  auth: {},
  app: {},
}));

import en from "@/i18n/messages/en";
import HomePage from "@/pages/HomePage";
import { renderWithProviders } from "../helpers/render";

function renderPage() {
  return renderWithProviders(<HomePage />, { route: "/en" });
}

describe("HomePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default mock: immediately return empty data for all onSnapshot calls
    mockOnSnapshot.mockImplementation(
      (_query: unknown, onNext: (snapshot: unknown) => void) => {
        onNext({ docs: [] });
        return vi.fn(); // unsubscribe
      }
    );
  });

  it("introduces Lucas, for screen readers too, and links his profiles", () => {
    renderPage();
    const heading = screen.getByRole("heading", { level: 1 });
    // The animated text is aria-hidden, so the name must not depend on it.
    expect(heading).toHaveAccessibleName(new RegExp(en.hero.roles[0]));
    for (const name of [/instagram/i, /linkedin/i, /github/i]) {
      expect(screen.getAllByRole("link", { name }).length).toBeGreaterThan(0);
    }
  });

  it("renders section titles", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Latest News")).toBeInTheDocument();
    });
  });

  it("renders with mocked Firestore data", async () => {
    mockOnSnapshot.mockImplementation(
      (_query: unknown, onNext: (snapshot: unknown) => void) => {
        onNext({
          docs: [
            {
              id: "1",
              data: () => ({
                title: "Test News",
                title_en: "Test News EN",
                description: "Desc",
                description_en: "Test description",
                url: "https://example.com",
                image: "https://example.com/img.png",
                timestamp: { seconds: 1705312800, nanoseconds: 0 },
                loaded: true,
              }),
            },
          ],
        });
        return vi.fn();
      }
    );

    renderPage();
    await waitFor(() => {
      expect(screen.getAllByText("Test News EN").length).toBeGreaterThan(0);
    });
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { uploadImage } = vi.hoisted(() => ({ uploadImage: vi.fn() }));
vi.mock("@/firebaseStorage", () => ({ storage: {} }));
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  uploadImage,
}));

import ImageField from "@/components/admin/fields/ImageField";
import { UploadError } from "@/lib/storage";

function setup(value = "") {
  const onChange = vi.fn();
  const { container } = render(
    <ImageField
      id="image"
      storagePath="images/intro"
      value={value}
      uiLocale="es"
      onChange={onChange}
    />
  );
  const choose = (file: File) =>
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [file] },
    });
  return { onChange, choose };
}
const PNG = new File(["x"], "a.png", { type: "image/png" });

describe("ImageField", () => {
  beforeEach(() => vi.clearAllMocks());

  it("stores the uploaded image's URL", async () => {
    uploadImage.mockResolvedValue("https://x/a.png");
    const { onChange, choose } = setup();
    choose(PNG);
    await vi.waitFor(() =>
      expect(onChange).toHaveBeenCalledWith("https://x/a.png")
    );
    expect(uploadImage.mock.calls[0][1]).toBe("images/intro");
  });

  it.each([
    [new UploadError("", "too-large"), /menos de 5 MB/],
    [new UploadError("", "wrong-type"), /archivos de imagen/],
    [new Error("boom"), /ha fallado/],
  ])(
    "explains a failed upload and keeps the old value",
    async (error, copy) => {
      uploadImage.mockRejectedValue(error);
      const { onChange, choose } = setup();
      choose(PNG);
      expect(await screen.findByRole("alert")).toHaveTextContent(copy);
      expect(onChange).not.toHaveBeenCalled();
    }
  );

  it("clears the value", async () => {
    const { onChange } = setup("https://x/a.png");
    await userEvent.click(screen.getByRole("button", { name: "Quitar" }));
    expect(onChange).toHaveBeenCalledWith("");
  });
});

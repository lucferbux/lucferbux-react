import { beforeEach, describe, expect, it, vi } from "vitest";

const { upload, ref } = vi.hoisted(() => ({
  upload: vi.fn(),
  ref: vi.fn((_storage: unknown, path: string) => ({ path })),
}));
vi.mock("firebase/storage", () => ({
  ref,
  uploadBytesResumable: upload,
  getDownloadURL: vi.fn(async (r: { path: string }) => `https://x/${r.path}`),
}));
vi.mock("@/firebaseStorage", () => ({ storage: {} }));

import { MAX_IMAGE_BYTES, buildObjectPath, uploadImage } from "@/lib/storage";

const file = (type: string, size = 10, name = "a.png") =>
  ({ type, size, name }) as unknown as File;

/** An upload task that reports 50% and then finishes or fails. */
function task(error?: Error) {
  upload.mockImplementation((target: unknown) => ({
    snapshot: { ref: target },
    on: (
      _event: string,
      next: (s: { bytesTransferred: number; totalBytes: number }) => void,
      fail: (e: Error) => void,
      done: () => void
    ) => {
      next({ bytesTransferred: 5, totalBytes: 10 });
      if (error) fail(error);
      else done();
    },
  }));
}

describe("uploadImage", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uploads under the prefix and returns the download URL", async () => {
    task();
    const progress = vi.fn();
    const url = await uploadImage(file("image/png"), "images/intro", progress);
    expect(url).toMatch(/^https:\/\/x\/images\/intro\/\d+-a\.png$/);
    expect(progress).toHaveBeenCalledWith(50);
  });

  it.each(["image/svg+xml", "text/html", ""])(
    "refuses %j before uploading anything",
    async (type) => {
      await expect(uploadImage(file(type), "images")).rejects.toMatchObject({
        code: "wrong-type",
      });
      expect(upload).not.toHaveBeenCalled();
    }
  );

  it("refuses files over the limit", async () => {
    await expect(
      uploadImage(file("image/png", MAX_IMAGE_BYTES + 1), "images")
    ).rejects.toMatchObject({ code: "too-large" });
  });

  it("reports a failed transfer", async () => {
    task(new Error("network"));
    await expect(
      uploadImage(file("image/png"), "images")
    ).rejects.toMatchObject({ code: "failed", message: "network" });
  });
});

describe("buildObjectPath", () => {
  it("cannot be steered out of its folder by a file name", () => {
    const path = buildObjectPath("images", "../../Ñandú foto.PNG");
    expect(path).toMatch(/^images\/\d+-[a-z0-9._-]+$/);
    expect(path.split("/")).toHaveLength(2);
  });
});

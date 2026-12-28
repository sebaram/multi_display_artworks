import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const api = vi.hoisted(() => vi.fn());
vi.mock("../../src/api/client", () => ({ api }));
import { Field } from "../../src/features/admin/Fields";
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const field = { name: "gltf_url", label: "GLTF URL", type: "string", required: true } as any;
const pick = () =>
  fireEvent.change(document.querySelector("input[type=file]")!, {
    target: { files: [new File(["glTF"], "chair.glb", { type: "" })] },
  });

it("uploads a GLB with its real type and fills in the model address", async () => {
  api.mockResolvedValue({ url: "/api/v1/wall-assets/1/content" });
  const early = vi.fn(), late = vi.fn();
  const view = render(<Field field={field} value="old.glb" change={early} editing />);
  pick();
  view.rerender(<Field field={field} value="old.glb" change={late} editing />);
  await waitFor(() => expect(late).toHaveBeenCalledWith("/api/v1/wall-assets/1/content"));
  expect(early).not.toHaveBeenCalled();
  const [path, init] = api.mock.calls[0];
  expect(path).toBe("/api/v1/wall-assets");
  expect((init.body.get("file") as File).type).toBe("model/gltf-binary");
});

it("does not change another item when the form closed during the upload", async () => {
  let finish!: (value: unknown) => void;
  api.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const change = vi.fn();
  const view = render(<Field field={field} value="" change={change} editing={false} />);
  pick();
  view.unmount();
  finish({ url: "/late" });
  await Promise.resolve();
  await Promise.resolve();
  expect(change).not.toHaveBeenCalled();
});

it("keeps the current model and shows the reason when an upload is refused", async () => {
  api.mockRejectedValue(new Error("invalid_media"));
  const change = vi.fn();
  render(<Field field={field} value="old.glb" change={change} editing />);
  pick();
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(change).not.toHaveBeenCalled();
});

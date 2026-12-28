import { useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { translate as t } from "../../app/i18n";
import { displayError } from "../../app/error-message";

/** Uploads a GLB and hands back its address; the surrounding form still has to be saved. */
export function ModelUpload({ onUploaded }: { onUploaded: (url: string) => void }) {
  const [status, setStatus] = useState<"" | "busy" | "done">("");
  const [error, setError] = useState("");
  // An upload can outlive edits to the form, or the form itself.
  const latest = useRef<typeof onUploaded | null>(onUploaded);
  useEffect(() => {
    latest.current = onUploaded;
    return () => {
      latest.current = null;
    };
  });
  async function upload(file: File) {
    setStatus("busy");
    setError("");
    try {
      const form = new FormData();
      // Browsers often send no type, or a generic one, for .glb files.
      form.append("file", new File([file], file.name, { type: "model/gltf-binary" }));
      const asset = await api<{ url: string }>("/api/v1/wall-assets", { method: "POST", body: form });
      latest.current?.(asset.url);
      setStatus("done");
    } catch (reason) {
      setStatus("");
      setError((reason as Error).message);
    }
  }
  return (
    <div className="model-upload">
      <label>
        {t("GLB 파일 업로드", "Upload GLB file")}
        <input
          type="file"
          accept=".glb,model/gltf-binary"
          disabled={status === "busy"}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void upload(file);
          }}
        />
      </label>
      {status && (
        <small role="status">
          {status === "busy"
            ? t("업로드 중…", "Uploading…")
            : t("업로드했습니다. 저장하면 적용됩니다.", "Uploaded. Save to apply it.")}
        </small>
      )}
      {error && <small role="alert">{displayError(error)}</small>}
    </div>
  );
}

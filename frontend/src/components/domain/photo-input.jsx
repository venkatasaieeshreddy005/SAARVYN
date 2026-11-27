import { useRef, useState } from "react";
import { uploadImage } from "@/lib/upload.js";
import { Button, Ph } from "../ui/primitives.jsx";
/** Camera or file photo capture with upload; shows the count of attached photos. */
export function PhotoInput({ keys, onChange, max = 3, label = "Add photo", large }) {
  const ref = useRef(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  return (
    <div className="flex flex-col gap-1">
      <input
        ref={ref}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        className="sr-only"
        aria-label={label}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setBusy(true);
          setErr(null);
          try {
            onChange([...keys, await uploadImage(f)]);
          } catch (x) {
            setErr(x.message);
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button
        type="button"
        variant="secondary"
        size={large ? "lg" : "md"}
        loading={busy}
        disabled={keys.length >= max}
        disabledReason={`Up to ${max} photos`}
        icon={<Ph.Camera size={20} />}
        onClick={() => ref.current?.click()}
      >
        {label} {keys.length ? `(${keys.length} attached)` : ""}
      </Button>
      {err ? (
        <p role="alert" className="caption-4 text-danger">
          {err}
        </p>
      ) : null}
    </div>
  );
}

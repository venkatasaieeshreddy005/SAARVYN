import { addressBody } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { useApi } from "@/lib/auth.jsx";
import { ConfirmDialog, Dialog, useToast } from "@/components/ui/overlays.jsx";
import {
  Button,
  Card,
  Checkbox,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  PageSkeleton,
  Ph,
} from "@/components/ui/primitives.jsx";
const blank = { label: "", line1: "", line2: "", locality: "", city: "", pin: "", isDefault: false };
/** Addresses (03 §8): list, add, edit; edits on an address attached to an active parcel must stay in the same branch. */
export default function Addresses() {
  const q = useApi("/me/addresses");
  const toast = useToast();
  const [edit, setEdit] = useState(null);
  const [del, setDel] = useState(null);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const save = async () => {
    if (!edit) return;
    const p = addressBody.safeParse({ ...edit.v, ...(edit.v.line2 ? {} : { line2: undefined }) });
    if (!p.success) return toast(p.error.issues[0].message, "danger");
    await api(edit.id ? `/me/addresses/${edit.id}` : "/me/addresses", {
      method: edit.id ? "PATCH" : "POST",
      body: p.data,
    }).then(
      () => {
        toast("Address saved.");
        setEdit(null);
        void q.refetch();
      },
      (e) => toast(e.message, "danger"),
    );
  };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Addresses"
        description="Addresses come from your orders. Changes to an address with a parcel on the way must stay in the same city area."
        actions={
          <Button icon={<Ph.Plus size={16} />} onClick={() => setEdit({ v: { ...blank } })}>
            Add address
          </Button>
        }
      />
      {!q.data.items.length ? (
        <EmptyState
          icon={<Ph.MapPin size={32} />}
          title="No addresses"
          text="Add one, or it appears when a seller ships to you."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {q.data.items.map((a) => (
            <Card
              key={a.id}
              title={a.label}
              actions={
                <div className="flex gap-1">
                  {a.isDefault ? <Chip tone="accent">Default</Chip> : null}
                  {a.inUse ? <Chip>Parcel on the way</Chip> : null}
                </div>
              }
            >
              <p className="body-6">
                {a.line1}
                {a.line2 ? `, ${a.line2}` : ""}, {a.locality}, {a.city} <span className="font-mono">{a.pin}</span>
              </p>
              <div className="mt-3 flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setEdit({
                      id: a.id,
                      v: {
                        label: a.label,
                        line1: a.line1,
                        line2: a.line2 ?? "",
                        locality: a.locality,
                        city: a.city,
                        pin: a.pin,
                        isDefault: a.isDefault,
                      },
                    })
                  }
                >
                  Edit
                </Button>
                {!a.inUse ? (
                  <Button size="sm" variant="ghost" onClick={() => setDel(a)}>
                    Remove
                  </Button>
                ) : null}
              </div>
            </Card>
          ))}
        </div>
      )}
      <Dialog
        open={!!edit}
        onOpenChange={(o) => !o && setEdit(null)}
        title={edit?.id ? "Edit address" : "Add address"}
        footer={<Button onClick={save}>Save</Button>}
      >
        {edit ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {["label", "line1", "line2", "locality", "city", "pin"].map((k) => (
              <Field
                key={k}
                label={
                  {
                    label: "Label",
                    line1: "Address line 1",
                    line2: "Address line 2",
                    locality: "Locality",
                    city: "City",
                    pin: "PIN code",
                  }[k]
                }
              >
                {(f) => (
                  <Input
                    id={f.id}
                    className={k === "pin" ? "font-mono" : undefined}
                    inputMode={k === "pin" ? "numeric" : undefined}
                    maxLength={k === "pin" ? 6 : undefined}
                    value={edit.v[k]}
                    onChange={(e) => setEdit({ ...edit, v: { ...edit.v, [k]: e.target.value } })}
                  />
                )}
              </Field>
            ))}
            <Checkbox
              label="Make this my default"
              checked={edit.v.isDefault}
              onChange={(e) => setEdit({ ...edit, v: { ...edit.v, isDefault: e.target.checked } })}
            />
          </div>
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && setDel(null)}
        title={`Remove ${del?.label ?? ""}`}
        consequence="Future parcels will not use this address."
        confirmLabel="Remove"
        onConfirm={() =>
          api(`/me/addresses/${del.id}`, { method: "DELETE" }).then(
            () => {
              toast("Address removed.");
              void q.refetch();
            },
            (e) => toast(e.message, "danger"),
          )
        }
      />
    </div>
  );
}

import { portalReturnBody } from "@saarvyn/shared";
import { useState } from "react";
import { api } from "@/lib/api.js";
import { ReturnsTable } from "@/components/domain/returns.jsx";
import { Dialog, useToast } from "@/components/ui/overlays.jsx";
import { Button, Checkbox, Field, Input, PageHeader, Ph, Textarea } from "@/components/ui/primitives.jsx";
/** Partner returns (03 §7): create a return for a delivered shipment (exchange optional) and track it. */
export default function PartnerReturns() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ parcelId: "", reason: "", partnerReturnId: "", withExchange: false });
  const [key, setKey] = useState(0);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Returns"
        description="The customer picks a pickup window and exchanges happen in the same visit."
        actions={
          <Button icon={<Ph.Plus size={16} />} onClick={() => setOpen(true)}>
            Create return
          </Button>
        }
      />
      <div key={key}>
        <ReturnsTable />
      </div>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Create a return"
        footer={
          <Button
            onClick={async () => {
              const p = portalReturnBody.safeParse({
                parcelId: v.parcelId.trim(),
                reason: v.reason,
                withExchange: v.withExchange,
                ...(v.partnerReturnId ? { partnerReturnId: v.partnerReturnId } : {}),
              });
              if (!p.success) return toast(p.error.issues[0].message, "danger");
              try {
                const r = await api("/returns", { body: p.data });
                toast(`Return ${r.code} created. The customer is emailed to pick a window.`);
                setOpen(false);
                setV({ parcelId: "", reason: "", partnerReturnId: "", withExchange: false });
                setKey((k) => k + 1);
              } catch (e) {
                toast(e.message, "danger");
              }
            }}
          >
            Create return
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Delivered shipment" description="SAARVYN ID or your tracking ID.">
            {(f) => (
              <Input
                id={f.id}
                className="font-mono"
                value={v.parcelId}
                onChange={(e) => setV({ ...v, parcelId: e.target.value })}
              />
            )}
          </Field>
          <Field label="Reason" required>
            {(f) => (
              <Textarea id={f.id} rows={2} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
            )}
          </Field>
          <Field label="Your return ID">
            {(f) => (
              <Input
                id={f.id}
                className="font-mono"
                value={v.partnerReturnId}
                onChange={(e) => setV({ ...v, partnerReturnId: e.target.value })}
                placeholder="Optional"
              />
            )}
          </Field>
          <Checkbox
            label="Exchange: send a replacement in the same visit"
            checked={v.withExchange}
            onChange={(e) => setV({ ...v, withExchange: e.target.checked })}
          />
        </div>
      </Dialog>
    </div>
  );
}

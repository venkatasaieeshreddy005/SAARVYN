import { API_URL } from "@/lib/api.js";
import { useAuth } from "@/lib/auth.jsx";
import { PartnerIntegration } from "@/components/domain/partner-integration.jsx";
import { Card, PageHeader } from "@/components/ui/primitives.jsx";
const SAMPLE = {
  id: "evt_01J9ZK6Y7Q",
  type: "shipment.delivered",
  occurredAt: "2026-11-14T10:42:11.000Z",
  data: {
    saarvynId: "SAR-HYD-2026-000123",
    trackingId: "AMZ-DEMO-1000123",
    orderId: "404-1234567-1234567",
    status: "DELIVERED",
    window: "W2",
    otpVerified: true,
    onTime: true,
  },
};
/** API and webhooks (03 §7): keys, webhook URL and secret, delivery log with replay, sample payloads, API docs link. */
export default function PartnerIntegrationPage() {
  const { me } = useAuth();
  if (!me?.user.partnerId) return null;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="API and webhooks"
        description="Send manifests by API and receive a signed webhook for every status change."
      />
      <PartnerIntegration partnerId={me.user.partnerId} />
      <Card title="Sample webhook">
        <p className="caption-2 text-muted">
          Signed in the X-Saarvyn-Signature header as sha256=HMAC SHA256 of the X-Saarvyn-Timestamp value, a dot and the
          raw body. During secret rotation two signatures are sent, separated by a comma.
        </p>
        <pre className="mt-2 overflow-auto rounded-lg bg-surface-hover p-3 font-mono caption-4">
          {JSON.stringify(SAMPLE, null, 2)}
        </pre>
      </Card>
      <Card title="API reference">
        <a href={`${API_URL}/api/docs`} target="_blank" rel="noopener noreferrer" className="underline">
          Open the OpenAPI docs (partner API section)
        </a>
      </Card>
    </div>
  );
}

import { useState } from "react";
import { COURIER_GUY_TRACKING_URL } from "../../api/_shared/courierTracking";

export default function CourierShipmentTracking({ waybill, unavailable }: {
  waybill?: string | null;
  unavailable?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  return (
    <section className="mt-4 space-y-2 border-t border-border pt-3 text-sm" aria-label="Shipment tracking">
      <h2 className="font-semibold">Shipment tracking</h2>
      {waybill ? (
        <>
          <p>The Courier Guy waybill <strong className="break-all font-mono select-all">{waybill}</strong></p>
          <p className="text-muted-foreground">Enter the waybill on The Courier Guy’s site for the latest scans and collection status. For locker deliveries, follow the collection instructions from the courier.</p>
          <div className="flex flex-wrap gap-2">
            <a className="inline-flex min-h-11 items-center rounded-lg bg-primary px-3 font-semibold text-primary-foreground" href={COURIER_GUY_TRACKING_URL} target="_blank" rel="noopener noreferrer">Track with The Courier Guy</a>
            <button type="button" className="min-h-11 rounded-lg border px-3 font-semibold" onClick={async () => {
              try {
                await navigator.clipboard.writeText(waybill);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}>Copy waybill</button>
          </div>
          {copied && <p role="status">Waybill copied</p>}
        </>
      ) : (
        <p className="text-muted-foreground">
          {unavailable ? "Shipment tracking is temporarily unavailable. Check again shortly." : "Your waybill will appear here once it’s added to your order."}
        </p>
      )}
    </section>
  );
}

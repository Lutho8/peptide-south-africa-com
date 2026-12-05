# East London fulfilment integration pilot

This local integration exercises the handoff and return message before a partner is selected. The input is a reviewed copy of one paid storefront order and its linked `pending_pick` shipment. The `approved_for_partner` flag records the operator’s pilot decision in the input file. Run the examples with Python 3 from the repository root.

```sh
psa_pilot_dir=$(mktemp -d)
python3 scripts/fulfilment-partner-pilot.py prepare docs/examples/fulfilment-pilot/order.json > "$psa_pilot_dir/handoff.json"
python3 scripts/fulfilment-partner-pilot.py review "$psa_pilot_dir/handoff.json" docs/examples/fulfilment-pilot/dispatch.json
```

The handoff contains the PSA reference, shipment ID, packing profile and SKU quantities. It omits buyer and payment details. During the first pilot PSA supplies the delivery label through the agreed private channel. The partner uses the shipment ID to recognise retries and returns it on every response. A changed pick list for an accepted shipment needs operator coordination. Expand bundle SKUs into approved stock lines before export.

The partner returns an event ID, a timestamp with its time zone and a status of `accepted`, `exception` or `dispatched`. Exceptions require a reason. Dispatch requires the Courier Guy waybill, all packed quantities and a lot for each insulated line. A line supplied from multiple lots needs review outside this first contract. PSA checks the acknowledgement against the saved handoff and matches the waybill to courier evidence before recording it. Partner events and waybills are held for human review. The local command sends no network requests and writes no order or shipment records.

Keep Cape Town as the dispatch point during qualification. Start with dummy parcels. Before live onboarding, agree the warehouse site, permitted catalogue, stock and packing process, acceptance and dispatch service levels, returns, custody, data handling and transport format. Confirm physical handoff and route suitability with the courier. Record the item quantities and lots using the existing packing checks. After a partner proves the format, add a scoped transport, durable event ID and shipment deduplication, replay protection, explicit shipment-state transitions and a reconciliation queue.

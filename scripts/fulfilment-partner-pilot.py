"""Prepare a local partner pick list and reconcile a partner response for review."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from uuid import UUID


VERSION = "psa-fulfilment-pilot-v1"
WAYBILL = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{2,63}")
REFERENCE = re.compile(r"(?:PSA-[A-Z0-9]{6}(?:-[A-Z0-9]{8})?|TEST-[A-Z0-9-]{1,48})")


def object_value(value, message):
    if not isinstance(value, dict):
        raise ValueError(message)
    return value


def required_text(value, name):
    if not isinstance(value, str) or not value.strip() or len(value) > 120:
        raise ValueError(f"{name} must be a non-empty string of at most 120 characters")
    return value.strip()


def prepare(source):
    source = object_value(source, "Expected a reviewed order object")
    if source.get("status") != "paid" or source.get("approved_for_partner") is not True:
        raise ValueError("Only paid orders with explicit staff approval are eligible")
    reference = required_text(source.get("public_ref"), "Order reference")
    if not REFERENCE.fullmatch(reference):
        raise ValueError("Use a PSA storefront reference or a TEST reference")
    shipment = object_value(source.get("shipment"), "A linked shipment is required")
    order_id = str(UUID(required_text(source.get("id"), "Storefront order ID")))
    shipment_order_id = str(UUID(required_text(shipment.get("web_order_id"), "Shipment storefront order ID")))
    if order_id != shipment_order_id or shipment.get("status") != "pending_pick":
        raise ValueError("The linked shipment must belong to this order and be waiting to be picked")
    shipment_id = str(UUID(required_text(shipment.get("id"), "Shipment ID")))
    profile = shipment.get("packing_profile")
    if profile not in ("ambient_accessories", "insulated"):
        raise ValueError("The shipment has no recognised packing profile")
    items = source.get("order_items")
    if not isinstance(items, list) or not items:
        raise ValueError("The order must have at least one item")
    lines = []
    for index, item in enumerate(items, 1):
        item = object_value(item, "Invalid order item")
        quantity = item.get("quantity")
        if item.get("kind") != "item" or type(quantity) is not int or quantity < 1:
            raise ValueError(f"Line {index} needs a stock SKU and positive integer quantity. Expand bundles into stock lines first.")
        variant = item.get("variantLabel")
        lines.append({
            "line": index,
            "sku": required_text(item.get("sku"), "SKU"),
            "variant": required_text(variant, "Variant") if variant is not None else None,
            "quantity": quantity,
        })
    return {
        "schema": VERSION,
        "handoff_id": shipment_id,
        "order_reference": reference,
        "packing_profile": profile,
        "lines": lines,
    }


def check_response(handoff, receipt):
    handoff = object_value(handoff, "Expected the saved handoff")
    receipt = object_value(receipt, "Expected a partner response")
    if (
        handoff.get("schema") != VERSION or receipt.get("schema") != VERSION
        or handoff.get("handoff_id") != receipt.get("handoff_id")
        or handoff.get("order_reference") != receipt.get("order_reference")
    ):
        raise ValueError("The response does not match the saved handoff")
    received_at = required_text(receipt.get("occurred_at"), "Partner event time")
    timestamp = datetime.fromisoformat(received_at.replace("Z", "+00:00"))
    if timestamp.utcoffset() is None:
        raise ValueError("Partner event time must include its time zone")
    partner_event = required_text(receipt.get("event_id"), "Partner event ID")
    status = receipt.get("status")
    if status not in ("accepted", "exception", "dispatched"):
        raise ValueError("Expected an accepted, exception or dispatched response")
    review = {
        "handoff_id": handoff["handoff_id"],
        "order_reference": handoff["order_reference"],
        "partner_event_id": partner_event,
        "occurred_at": timestamp.astimezone(timezone.utc).isoformat(),
        "reported_status": status,
        "review_required": True,
    }
    if status == "exception":
        review["reason"] = required_text(receipt.get("reason"), "Exception reason")
    if status == "dispatched":
        waybill = required_text(receipt.get("waybill"), "Courier waybill")
        if receipt.get("carrier") != "The Courier Guy" or not WAYBILL.fullmatch(waybill):
            raise ValueError("Dispatch requires a valid The Courier Guy waybill")
        lines = handoff["lines"]
        expected = {line["line"]: line["quantity"] for line in lines}
        reported = receipt.get("packed_lines")
        if not isinstance(reported, list):
            raise ValueError("Dispatch requires a packed line for every handoff line")
        packed_lines = []
        for packed in reported:
            packed = object_value(packed, "Invalid packed line")
            line = packed.get("line")
            quantity = packed.get("quantity")
            if type(line) is not int or type(quantity) is not int or expected.get(line) != quantity:
                raise ValueError("Packed lines must match the requested lines and quantities exactly")
            del expected[line]
            packed_line = {"line": line, "quantity": quantity}
            if handoff.get("packing_profile") == "insulated":
                packed_line["lot"] = required_text(packed.get("lot"), "Packed lot")
            packed_lines.append(packed_line)
        if expected:
            raise ValueError("Dispatch is missing one or more packed lines")
        review.update(carrier=receipt["carrier"], waybill=waybill, packed_lines=packed_lines)
    return review


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    prepare_command = commands.add_parser("prepare")
    prepare_command.add_argument("source", type=Path)
    review_command = commands.add_parser("review")
    review_command.add_argument("handoff", type=Path)
    review_command.add_argument("receipt", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "prepare":
            output = prepare(json.loads(args.source.read_text(encoding="utf-8")))
        else:
            output = check_response(
                json.loads(args.handoff.read_text(encoding="utf-8")),
                json.loads(args.receipt.read_text(encoding="utf-8")),
            )
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f"Pilot rejected the input: {error}\n")
    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()

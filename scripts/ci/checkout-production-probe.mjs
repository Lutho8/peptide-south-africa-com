import { probeCheckout } from "../../ops/checkout-monitor/probe.mjs";

const reason = await probeCheckout({ base: process.env.BASE_URL || undefined });
if (reason) process.exitCode = 1;
else console.log("Production guest and database checks passed; no order created.");

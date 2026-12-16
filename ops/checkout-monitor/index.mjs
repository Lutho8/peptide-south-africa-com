import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Graphed } from "@graphed-inc/sdk";
import { nextStep } from "./alert.mjs";
import { probeCheckout } from "./probe.mjs";

const ALERT_TO = "orders@peptide-south-africa.com";
const object = { Bucket: process.env.GRAPHED_STORAGE_BUCKET, Key: "checkout-monitor/state.json" };
const s3 = new S3Client({
  region: "us-west-2",
  endpoint: process.env.GRAPHED_STORAGE_ENDPOINT,
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.GRAPHED_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: process.env.GRAPHED_STORAGE_SECRET_ACCESS_KEY,
  },
});

async function readState() {
  try {
    return JSON.parse(await (await s3.send(new GetObjectCommand(object))).Body.transformToString());
  } catch (error) {
    if (error.name !== "NoSuchKey" && error.$metadata?.httpStatusCode !== 404)
      console.error("State unreadable, alerting without history:", error.name);
    return {};
  }
}

const send = (message) =>
  new Graphed().tools.run("apify:apify~send-mail", { to: ALERT_TO, ...message }, { timeoutSeconds: 180 });

if (process.argv.includes("--test-alert")) {
  await send({
    subject: "Test: PSA checkout alerts are working",
    text: "This is a test. Checkout is fine. If checkout stops working, the alert will arrive at this address.",
  });
  console.log("Test alert sent.");
} else {
  const reason = await probeCheckout({ attempts: 3 });
  const { state, message } = nextStep(await readState(), reason, Date.now());
  // Send before saving, so a failed send is tried again on the next run.
  if (message) await send(message);
  await s3.send(new PutObjectCommand({ ...object, Body: JSON.stringify(state), ContentType: "application/json" }));
  console.log(reason ? `Checkout failing: ${reason}` : "Checkout healthy; no order created.");
}

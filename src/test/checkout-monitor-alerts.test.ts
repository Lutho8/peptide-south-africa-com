import { expect, it } from "vitest";
import { nextStep } from "../../ops/checkout-monitor/alert.mjs";

const hour = 3_600_000;

it("alerts once per outage, reminds every four hours and sends one all-clear", () => {
  const first = nextStep({}, "HTTP 503", 1000);
  expect(first.message).toMatchObject({ subject: "PSA checkout is DOWN" });
  const quiet = nextStep(first.state, "HTTP 503", 1000 + hour);
  expect(quiet.message).toBeFalsy();
  const reminder = nextStep(quiet.state, "HTTP 503", 1000 + 4 * hour);
  expect(reminder.message).toBeTruthy();
  expect(reminder.state.since).toBe(1000);
  const recovered = nextStep(reminder.state, null, 1000 + 5 * hour);
  expect(recovered.message).toMatchObject({ subject: "PSA checkout is working again" });
  expect(nextStep(recovered.state, null, 1000 + 6 * hour).message).toBeFalsy();
});

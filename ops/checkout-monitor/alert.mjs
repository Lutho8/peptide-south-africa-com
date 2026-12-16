const REMIND_AFTER_MS = 4 * 60 * 60 * 1000;

/** Decide what to send: one alert per outage, a reminder every 4 hours, one all-clear. */
export function nextStep(previous, reason, now) {
  if (reason) {
    const since = previous?.since ?? now;
    const due = !previous?.since || now - (previous.alertedAt ?? 0) >= REMIND_AFTER_MS;
    return {
      state: { since, alertedAt: due ? now : previous.alertedAt },
      message: due && {
        subject: "PSA checkout is DOWN",
        text: `Customers may not be able to order on peptide-south-africa.com.\n\nFailing since: ${new Date(since).toISOString()}\nReason: ${reason}\n\nAsk No.8 in Buzz to fix it. Until then, take orders on WhatsApp.`,
      },
    };
  }
  return {
    state: {},
    message: previous?.since && {
      subject: "PSA checkout is working again",
      text: `Checkout passed its latest check. It had been failing since ${new Date(previous.since).toISOString()}.`,
    },
  };
}

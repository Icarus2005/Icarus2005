// Pure reporting calculations. Estimates and provider totals are alternative
// measures of the same usage, never additive. Amounts are integer credits.
const valid = (n) => Number.isSafeInteger(n) && n >= 0;

export function reconcileCredits({ providerTotal, attributedProvider, estimatedUnsettled }) {
  if (![providerTotal, attributedProvider, estimatedUnsettled].every(valid)) {
    return { status: 'unavailable' };
  }
  if (attributedProvider > providerTotal) {
    return { status: 'inconsistent', providerTotal, attributedProvider, estimatedUnsettled };
  }
  return {
    status: 'available', providerTotal, attributedProvider,
    unattributedProvider: providerTotal - attributedProvider,
    // Not a charge or a provider-reported total.
    estimatedUnsettled,
  };
}

export function budgetWarnings(used, limit, thresholds = [50, 75, 90]) {
  if (!valid(used) || !valid(limit) || limit === 0 || !Array.isArray(thresholds) ||
      thresholds.some((t) => !Number.isInteger(t) || t < 1 || t > 100)) return [];
  return [...new Set(thresholds)].sort((a, b) => a - b)
    .filter((t) => BigInt(used) * 100n >= BigInt(limit) * BigInt(t));
}

export function forecastPeriod(used, elapsedSeconds, totalSeconds) {
  if (![used, elapsedSeconds, totalSeconds].every(valid) || elapsedSeconds === 0 ||
      totalSeconds === 0 || elapsedSeconds > totalSeconds) return null;
  const forecast = (BigInt(used) * BigInt(totalSeconds) + BigInt(elapsedSeconds) - 1n) / BigInt(elapsedSeconds);
  return forecast <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(forecast) : null;
}

// A policy calculation only. Call within the same serializable transaction
// that records a reservation; this function alone cannot enforce a budget.
export const INITIAL_DAILY_LIMITS = Object.freeze({
  placepulse: 2000,
  brandsprk: 3000,
  ecommerce: 1000,
});
export const INITIAL_COMBINED_DAILY_LIMIT = 6000;

const isCredits = (n) => Number.isSafeInteger(n) && n >= 0;

export function evaluateQaReservation(input) {
  const { project, requested, dailyLimits, combinedDailyLimit, monthlyLimit,
    projectDailyUsed, combinedDailyUsed, monthlyUsed, providerRemaining,
    protectedReserve, unreconciledExposure } = input;
  if (!dailyLimits || !Object.hasOwn(dailyLimits, project)) return { allowed: false, reason: 'unknown_project' };
  const numbers = [requested, dailyLimits[project], combinedDailyLimit, monthlyLimit,
    projectDailyUsed, combinedDailyUsed, monthlyUsed, providerRemaining,
    protectedReserve, unreconciledExposure];
  if (!numbers.every(isCredits) || requested === 0) return { allowed: false, reason: 'invalid_or_missing_input' };

  // Used figures must include outstanding holds not already included in
  // providerRemaining. unreconciledExposure covers usage absent from the
  // provider snapshot, including holds. Callers must prevent double counting.
  const available = Math.max(0, Math.min(
    dailyLimits[project] - projectDailyUsed,
    combinedDailyLimit - combinedDailyUsed,
    monthlyLimit - monthlyUsed,
    providerRemaining - protectedReserve - unreconciledExposure,
  ));
  return { allowed: requested <= available, available, reason: requested <= available ? 'within_limits' : 'limit_exceeded' };
}

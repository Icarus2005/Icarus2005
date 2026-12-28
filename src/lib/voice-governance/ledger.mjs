import { evaluateQaReservation } from './qa-budget.mjs';

// Store contract: withLockedAccount MUST acquire a cross-process account lock
// inside a DB transaction. Its tx must read the current policy, provider
// snapshot, usage and holds AFTER acquiring that lock, then write atomically.
// No production storage adapter or HTTP route is provided in this draft.
export async function reserveQa(store, request) {
  const { account, project, requestId, requested } = request;
  if (typeof account !== 'string' || !account || typeof project !== 'string' || !project ||
      typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(requestId) ||
      !Number.isSafeInteger(requested) || requested < 1) return { status: 'invalid' };

  return store.withLockedAccount(account, async (tx) => {
    const prior = await tx.findReservation(requestId);
    if (prior) {
      if (prior.project !== project || prior.requested !== requested) return { status: 'conflict' };
      return { status: 'replayed', reservation: prior };
    }
    // Snapshot validity, timing, period and all existing holds must be
    // checked by the store using trusted server time, never by the client.
    const state = await tx.getBudgetState(project);
    if (!state || state.snapshotFresh !== true) return { status: 'unavailable' };
    const decision = evaluateQaReservation({ ...state, project, requested });
    if (!decision.allowed) return { status: 'denied', reason: decision.reason };
    const reservation = await tx.insertReservation({ requestId, project, requested });
    return { status: 'reserved', reservation };
  });
}

// Called only after authenticated provider reconciliation. Unknown or failed
// sessions retain their hold until a trusted outcome is established.
export async function settleQa(store, { account, requestId, providerReference, actualCredits }) {
  if (typeof account !== 'string' || !account || typeof requestId !== 'string' ||
      !/^[A-Za-z0-9_-]{8,128}$/.test(requestId) || typeof providerReference !== 'string' ||
      !/^[A-Za-z0-9_.:-]{1,160}$/.test(providerReference) ||
      !Number.isSafeInteger(actualCredits) || actualCredits < 0) return { status: 'invalid' };
  return store.withLockedAccount(account, async (tx) => {
    const reservation = await tx.findReservation(requestId);
    if (!reservation) return { status: 'not_found' };
    if (reservation.status === 'settled') {
      return reservation.providerReference === providerReference && reservation.actualCredits === actualCredits
        ? { status: 'replayed' } : { status: 'conflict' };
    }
    if (reservation.status && reservation.status !== 'reserved') return { status: 'conflict' };
    const existing = await tx.findProviderReference(providerReference);
    if (existing && existing.requestId !== requestId) return { status: 'conflict' };
    await tx.settleReservation(requestId, { providerReference, actualCredits });
    return { status: 'settled', overrun: actualCredits > reservation.requested };
  });
}

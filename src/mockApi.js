const RECEIPTS_KEY = 'fieldlog.mock-receipts.v1';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Local fake endpoint. No network requests or real backend. A visit ID is the
// idempotency key. Receipts survive restarts to model a server acknowledgement.
function createMockApi({ storage, isOnline, delay = wait }) {
  return async visit => {
    if (!isOnline()) throw new Error('Connection lost');
    await delay(650);
    if (!isOnline()) throw new Error('Connection lost');
    const raw = await storage.getItem(RECEIPTS_KEY);
    const receipts = raw ? JSON.parse(raw) : {};
    if (Object.prototype.hasOwnProperty.call(receipts, visit.id)) return receipts[visit.id];
    // Deterministic transient failure makes retries easy to demonstrate.
    if (visit.attempts === 0) throw new Error('Temporary service failure (demo)');
    // Store the actual submitted fields, not just a sync flag. The fake server
    // keeps one accepted payload per visit even if the acknowledgment is lost.
    const { id, shopName, outcome, note, createdAt } = visit;
    const receipt = { id, shopName, outcome, note, createdAt, acceptedAt: new Date().toISOString() };
    await storage.setItem(RECEIPTS_KEY, JSON.stringify({ ...receipts, [visit.id]: receipt }));
    return receipt;
  };
}
module.exports = { createMockApi, RECEIPTS_KEY };

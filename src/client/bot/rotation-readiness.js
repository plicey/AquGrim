// The readiness policy shared by both rotation hosts: the Auto Attack runner (main fallback and
// game page) and the Bot Manager engine. One home for what "ready" means, how a readiness run
// reads its slots (one batch then per-slot retries), and how a contiguous plain run is collected.
(function (root, factory) {
    if (typeof module !== 'undefined' && module.exports) module.exports = factory();
    else root.rotationReadiness = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    /** A finite readiness number, or null when the game did not answer one. */
    function finiteNumber(value) {
        return value !== null && value !== undefined && isFinite(Number(value));
    }

    /** The one readiness rule: a finite number at or below zero means ready. */
    function readyValue(value) {
        return finiteNumber(value) && Number(value) <= 0;
    }

    /**
     * Readiness for a run of slots. Try `options.readBatch(slots)` once; when it answers an
     * invalid or unreadable batch, retry each slot through `options.readOne(slot)`. Null means
     * the set could not be read. A thrown cancellation is rethrown so a stale loop can stop.
     */
    async function readReadiness(slots, options) {
        const deps = options || {};
        const list = (Array.isArray(slots) ? slots : []).map(String);
        if (!list.length) return [];
        try {
            if (typeof deps.readBatch === 'function') {
                const batch = await deps.readBatch(list);
                if (Array.isArray(batch) && batch.length === list.length && batch.every(finiteNumber)) {
                    return batch.map(Number);
                }
            }
            if (typeof deps.readOne !== 'function') return null;
            const values = [];
            for (let i = 0; i < list.length; i++) {
                const value = await deps.readOne(list[i]);
                if (!finiteNumber(value)) return null;
                values.push(Number(value));
            }
            return values;
        } catch (error) {
            if (deps.cancelled !== undefined && error === deps.cancelled) throw error;
            return null;
        }
    }

    /**
     * The contiguous run of plain rows starting at `from`, wrapping once. `entryOf(at)` returns
     * the run entry for a plain position or null at the first control/conditional/wait row;
     * `next(at)` advances one rotation position. Shared so neither rotation reorders past a row
     * whose turn is not a plain cast.
     */
    function plainRun(from, limit, next, entryOf) {
        const rows = [];
        const seen = {};
        let at = from;
        for (let step = 0; step < limit; step++) {
            if (seen[at]) break;
            seen[at] = true;
            const entry = entryOf(at);
            if (!entry) break;
            rows.push(entry);
            at = next(at);
        }
        return rows;
    }

    return {
        finiteNumber: finiteNumber,
        readyValue: readyValue,
        readReadiness: readReadiness,
        plainRun: plainRun
    };
});

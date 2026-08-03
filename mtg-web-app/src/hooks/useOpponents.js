import { useCallback, useEffect, useMemo, useState } from 'react';

/**
 * Opponents the active player can attack, plus the per-opponent damage
 * corrections made by hand on the keypad.
 *
 * Deliberately NOT part of useGameState: an opponent list is a combat-targeting
 * concern, and the damage corrections are display corrections the engine and
 * the undo history never act on (same reasoning as the single `damageOverride`
 * this replaces). Attack assignments themselves live on the cards
 * (`card.attackingTarget`), so undo/redo carries them for free.
 *
 * Default is a 4-player Commander pod (three opponents); drop to one for 1v1.
 */

export const MIN_OPPONENTS = 1;
export const MAX_OPPONENTS = 5;
const DEFAULT_OPPONENT_COUNT = 3;

const makeOpponent = (index) => ({
    id: `opp-${index + 1}`,
    name: `Opp ${index + 1}`,
    index
});

const buildOpponents = (count) => Array.from({ length: count }, (_, i) => makeOpponent(i));

const clampCount = (count) => Math.max(MIN_OPPONENTS, Math.min(MAX_OPPONENTS, count));

const useOpponents = ({ turnNumber } = {}) => {
    const [opponentCount, setCount] = useState(DEFAULT_OPPONENT_COUNT);

    // Ids are positional (`opp-1`…), so the list is fully derived from the count.
    const opponents = useMemo(() => buildOpponents(opponentCount), [opponentCount]);

    // Who new attackers are assigned to, and whose total the keypad edits.
    const [activeOpponentId, setActiveOpponentId] = useState(() => makeOpponent(0).id);

    // { [opponentId]: BigInt } — a hand-set total that replaces the calculated one.
    const [damageOverrides, setDamageOverrides] = useState({});

    // A correction is scoped to the turn, not to the Combat Damage step: the
    // keypad is reachable from the More menu at any point, so a value set during
    // Main 1 has to survive into combat. The Edited chip reverts it sooner.
    useEffect(() => {
        setDamageOverrides({});
    }, [turnNumber]);

    // Shrinking the pod can orphan the active selection.
    useEffect(() => {
        if (!opponents.some(o => o.id === activeOpponentId)) {
            setActiveOpponentId(opponents[opponents.length - 1]?.id ?? null);
        }
    }, [opponents, activeOpponentId]);

    const setOpponentCount = useCallback((next) => {
        const count = clampCount(typeof next === 'number' ? next : DEFAULT_OPPONENT_COUNT);
        setCount(count);
        // Drop corrections for opponents that no longer exist, so re-adding one
        // does not resurrect a stale total.
        const liveIds = new Set(buildOpponents(count).map(o => o.id));
        setDamageOverrides(prev => Object.fromEntries(
            Object.entries(prev).filter(([id]) => liveIds.has(id))
        ));
        return count;
    }, []);

    const addOpponent = useCallback(() => setOpponentCount(opponentCount + 1), [opponentCount, setOpponentCount]);
    const removeOpponent = useCallback(() => setOpponentCount(opponentCount - 1), [opponentCount, setOpponentCount]);

    const setDamageOverride = useCallback((opponentId, value) => {
        if (!opponentId) return;
        setDamageOverrides(prev => ({ ...prev, [opponentId]: value }));
    }, []);

    const clearDamageOverride = useCallback((opponentId) => {
        if (!opponentId) return;
        setDamageOverrides(prev => {
            if (!(opponentId in prev)) return prev;
            const { [opponentId]: _dropped, ...rest } = prev;
            return rest;
        });
    }, []);

    const clearAllDamageOverrides = useCallback(() => setDamageOverrides({}), []);

    // Falls back to the first opponent so callers always have somewhere to send
    // an attacker, even mid-resize.
    const activeOpponent = opponents.find(o => o.id === activeOpponentId) || opponents[0] || null;

    return {
        opponents,
        opponentCount,
        setOpponentCount,
        addOpponent,
        removeOpponent,
        canAddOpponent: opponentCount < MAX_OPPONENTS,
        canRemoveOpponent: opponentCount > MIN_OPPONENTS,

        activeOpponent,
        activeOpponentId: activeOpponent?.id ?? null,
        setActiveOpponentId,

        damageOverrides,
        setDamageOverride,
        clearDamageOverride,
        clearAllDamageOverrides
    };
};

export default useOpponents;

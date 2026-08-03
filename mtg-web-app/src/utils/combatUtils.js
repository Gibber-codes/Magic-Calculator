import { calculateCardStats } from './cardUtils';

/**
 * Combat damage math. Everything here is BigInt — combo damage routinely
 * exceeds Number.MAX_SAFE_INTEGER — so no intermediate passes through Number.
 */

/** An attacker that will actually connect: attacking, not blocked, still on the battlefield. */
const isUnblockedAttacker = (c) => (
    c.attacking === true &&
    c.isBlocked !== true &&
    c.zone === 'battlefield'
);

/** A virtual token stack counts as N attackers, not one. */
const attackerCount = (c) => (c.isVirtualStack ? BigInt(c.virtualStackSize || 0n) : 1n);

/**
 * Calculates the total damage dealt by all unblocked attacking creatures,
 * across every opponent.
 *
 * @param {Array} cards - The current state of all cards on the battlefield.
 * @returns {bigint} The total damage amount.
 */
export const calculateUnblockedDamage = (cards) => {
    if (!cards || cards.length === 0) return 0n;

    let totalDamageBig = 0n;

    cards.filter(isUnblockedAttacker).forEach(attacker => {
        const stats = calculateCardStats(attacker, cards);
        const damage = BigInt(Math.max(0, stats.power));

        totalDamageBig += damage * attackerCount(attacker);
    });

    return totalDamageBig;
};

/**
 * Collapses a list of attackers into display rows, one per name+power, summing
 * counts and damage. Shared by the combat summary and the per-opponent strip so
 * both agree on the breakdown.
 */
export const groupAttackers = (attackers, allCards) => {
    const grouped = attackers.reduce((acc, attacker) => {
        const stats = calculateCardStats(attacker, allCards);
        const power = Math.max(0, stats.power);
        const count = attackerCount(attacker);
        const key = `${attacker.name}-${power}`;

        if (!acc[key]) {
            acc[key] = {
                name: attacker.name,
                power,
                count: 0n,
                totalPower: 0n,
                art: attacker.art_crop || attacker.image_normal
            };
        }
        acc[key].count += count;
        acc[key].totalPower += BigInt(power) * count;
        return acc;
    }, {});

    return Object.values(grouped);
};

/**
 * Count and total power for a set of attackers — the headline pair the attacker
 * picker shows per opponent while attacks are still being declared.
 */
export const summarizeAttackers = (attackers, allCards) => {
    const groups = groupAttackers(attackers, allCards);
    return {
        count: groups.reduce((sum, g) => sum + g.count, 0n),
        power: groups.reduce((sum, g) => sum + g.totalPower, 0n)
    };
};

/**
 * Which opponent an attacker is aimed at. An attacker with no assignment — or
 * one pointing at an opponent that has since been removed from the pod — folds
 * onto the first opponent, so the per-opponent totals always sum to
 * calculateUnblockedDamage rather than quietly losing damage.
 */
export const resolveAttackTarget = (card, opponents = []) => {
    if (opponents.some(o => o.id === card.attackingTarget)) return card.attackingTarget;
    return opponents[0]?.id ?? null;
};

/**
 * The per-opponent damage view model: what each opponent is taking, what the
 * player has corrected by hand, and the pod-wide total.
 *
 * `overrides` maps an opponent id to a hand-set BigInt total (from the keypad,
 * e.g. after subtracting blocked damage). An override replaces that opponent's
 * calculated damage and marks the row as edited when the two disagree.
 *
 * @param {Array} cards
 * @param {Array<{id: string, name: string}>} opponents
 * @param {Object<string, bigint>} overrides
 */
export const buildOpponentDamage = (cards = [], opponents = [], overrides = {}) => {
    const unblocked = (cards || []).filter(isUnblockedAttacker);

    const byTarget = new Map(opponents.map(o => [o.id, []]));
    unblocked.forEach(card => {
        const targetId = resolveAttackTarget(card, opponents);
        if (targetId !== null && byTarget.has(targetId)) byTarget.get(targetId).push(card);
    });

    const rows = opponents.map(opponent => {
        const attackers = groupAttackers(byTarget.get(opponent.id) || [], cards);
        const calculated = attackers.reduce((sum, a) => sum + a.totalPower, 0n);
        const override = overrides?.[opponent.id];
        const hasOverride = override !== undefined && override !== null;

        return {
            ...opponent,
            attackers,
            attackerCount: attackers.reduce((sum, a) => sum + a.count, 0n),
            calculated,
            value: hasOverride ? override : calculated,
            isEdited: hasOverride && override !== calculated
        };
    });

    return {
        rows,
        calculatedTotal: rows.reduce((sum, r) => sum + r.calculated, 0n),
        total: rows.reduce((sum, r) => sum + r.value, 0n),
        isEdited: rows.some(r => r.isEdited)
    };
};

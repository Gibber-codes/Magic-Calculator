import { describe, it, expect } from 'vitest';
import { buildOpponentDamage, calculateUnblockedDamage, resolveAttackTarget } from './combatUtils';

const creature = (overrides) => ({
    zone: 'battlefield',
    type_line: 'Creature',
    ...overrides,
});

const POD = [
    { id: 'opp-1', name: 'Opp 1', index: 0 },
    { id: 'opp-2', name: 'Opp 2', index: 1 },
    { id: 'opp-3', name: 'Opp 3', index: 2 },
];

describe('calculateUnblockedDamage', () => {
    it('returns 0n for an empty battlefield', () => {
        // BigInt even in the empty case, so callers never mix 0 and 0n.
        expect(calculateUnblockedDamage([])).toBe(0n);
        expect(calculateUnblockedDamage(null)).toBe(0n);
    });

    it('sums only unblocked attackers, as BigInt', () => {
        const cards = [
            creature({ id: 1, name: 'Grizzly Bears', power: '2', toughness: '2', attacking: true }),
            creature({ id: 2, name: 'Serra Angel', power: '4', toughness: '4', attacking: true, isBlocked: true }),
            creature({ id: 3, name: 'Wall of Omens', power: '0', toughness: '4' }),
        ];
        expect(calculateUnblockedDamage(cards)).toBe(2n);
    });

    it('multiplies damage by virtual stack size (TESTING.md §4: 1000 attacking 2/2s deal 2000)', () => {
        const cards = [
            creature({
                id: 1, name: 'Soldier Token', power: '2', toughness: '2',
                attacking: true, isVirtualStack: true, virtualStackSize: 1000,
            }),
        ];
        expect(calculateUnblockedDamage(cards)).toBe(2000n);
    });

    it('stays precise past Number.MAX_SAFE_INTEGER with BigInt stack sizes', () => {
        const cards = [
            creature({
                id: 1, name: 'Soldier Token', power: '2', toughness: '2',
                attacking: true, isVirtualStack: true, virtualStackSize: 10n ** 18n,
            }),
        ];
        expect(calculateUnblockedDamage(cards)).toBe(2n * 10n ** 18n);
    });
});

describe('resolveAttackTarget', () => {
    it('keeps an assignment that names a live opponent', () => {
        expect(resolveAttackTarget(creature({ attackingTarget: 'opp-2' }), POD)).toBe('opp-2');
    });

    it('folds an unassigned attacker onto the first opponent', () => {
        expect(resolveAttackTarget(creature({}), POD)).toBe('opp-1');
    });

    it('folds an attacker aimed at a removed opponent onto the first', () => {
        // The pod shrank from 3 to 1 while an attacker was still pointed at Opp 3.
        expect(resolveAttackTarget(creature({ attackingTarget: 'opp-3' }), [POD[0]])).toBe('opp-1');
    });

    it('returns null when there are no opponents', () => {
        expect(resolveAttackTarget(creature({ attackingTarget: 'opp-2' }), [])).toBe(null);
    });
});

describe('buildOpponentDamage', () => {
    it('splits damage by the opponent each attacker is aimed at', () => {
        const cards = [
            creature({ id: 1, name: 'Bears', power: '2', toughness: '2', attacking: true, attackingTarget: 'opp-1' }),
            creature({ id: 2, name: 'Angel', power: '4', toughness: '4', attacking: true, attackingTarget: 'opp-3' }),
            creature({ id: 3, name: 'Elk', power: '3', toughness: '3', attacking: true, attackingTarget: 'opp-3' }),
        ];

        const { rows, total } = buildOpponentDamage(cards, POD);

        expect(rows.map(r => r.value)).toEqual([2n, 0n, 7n]);
        expect(rows.map(r => r.attackerCount)).toEqual([1n, 0n, 2n]);
        expect(total).toBe(9n);
    });

    it('ignores blocked attackers and non-attackers', () => {
        const cards = [
            creature({ id: 1, name: 'Bears', power: '2', toughness: '2', attacking: true, attackingTarget: 'opp-1' }),
            creature({ id: 2, name: 'Angel', power: '4', toughness: '4', attacking: true, isBlocked: true, attackingTarget: 'opp-1' }),
            creature({ id: 3, name: 'Wall', power: '9', toughness: '9', attackingTarget: 'opp-1' }),
            creature({ id: 4, name: 'Dead Bears', power: '2', toughness: '2', attacking: true, zone: 'graveyard', attackingTarget: 'opp-1' }),
        ];

        expect(buildOpponentDamage(cards, POD).total).toBe(2n);
    });

    it('groups repeated attackers by name and power, virtual stacks included', () => {
        const cards = [
            creature({ id: 1, name: 'Saproling', power: '1', toughness: '1', attacking: true, attackingTarget: 'opp-2' }),
            creature({
                id: 2, name: 'Saproling', power: '1', toughness: '1', attacking: true,
                attackingTarget: 'opp-2', isVirtualStack: true, virtualStackSize: 1000,
            }),
            creature({ id: 3, name: 'Beast', power: '3', toughness: '3', attacking: true, attackingTarget: 'opp-2' }),
        ];

        const row = buildOpponentDamage(cards, POD).rows[1];

        expect(row.attackers).toHaveLength(2);
        expect(row.attackers.find(a => a.name === 'Saproling')).toMatchObject({ count: 1001n, totalPower: 1001n });
        expect(row.value).toBe(1004n);
    });

    it('never loses damage: per-opponent totals sum to calculateUnblockedDamage', () => {
        const cards = [
            creature({ id: 1, name: 'Bears', power: '2', toughness: '2', attacking: true }), // unassigned
            creature({ id: 2, name: 'Angel', power: '4', toughness: '4', attacking: true, attackingTarget: 'opp-2' }),
            creature({ id: 3, name: 'Ghost', power: '5', toughness: '5', attacking: true, attackingTarget: 'opp-9' }), // stale id
        ];

        expect(buildOpponentDamage(cards, POD).calculatedTotal).toBe(calculateUnblockedDamage(cards));
    });

    it('lets an override replace one opponent total and marks only that row edited', () => {
        const cards = [
            creature({ id: 1, name: 'Bears', power: '2', toughness: '2', attacking: true, attackingTarget: 'opp-1' }),
            creature({ id: 2, name: 'Angel', power: '4', toughness: '4', attacking: true, attackingTarget: 'opp-2' }),
        ];

        // Opp 2 blocked 3 of the 4 incoming damage.
        const { rows, total, calculatedTotal, isEdited } = buildOpponentDamage(cards, POD, { 'opp-2': 1n });

        expect(rows.map(r => r.value)).toEqual([2n, 1n, 0n]);
        expect(rows.map(r => r.isEdited)).toEqual([false, true, false]);
        expect(total).toBe(3n);
        expect(calculatedTotal).toBe(6n);
        expect(isEdited).toBe(true);
    });

    it('does not mark a row edited when the override matches the calculated damage', () => {
        const cards = [
            creature({ id: 1, name: 'Bears', power: '2', toughness: '2', attacking: true, attackingTarget: 'opp-1' }),
        ];

        const { rows, isEdited } = buildOpponentDamage(cards, POD, { 'opp-1': 2n });

        expect(rows[0].value).toBe(2n);
        expect(isEdited).toBe(false);
    });

    it('keeps an override of 0n, which is a real correction (everything blocked)', () => {
        const cards = [
            creature({ id: 1, name: 'Bears', power: '2', toughness: '2', attacking: true, attackingTarget: 'opp-1' }),
        ];

        const { rows, total } = buildOpponentDamage(cards, POD, { 'opp-1': 0n });

        expect(rows[0]).toMatchObject({ value: 0n, isEdited: true });
        expect(total).toBe(0n);
    });

    it('survives an empty pod without throwing', () => {
        const cards = [creature({ id: 1, name: 'Bears', power: '2', toughness: '2', attacking: true })];
        expect(buildOpponentDamage(cards, [])).toMatchObject({ rows: [], total: 0n });
    });
});

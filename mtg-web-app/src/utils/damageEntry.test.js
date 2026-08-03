import { describe, it, expect } from 'vitest';
import {
    createEntryState,
    pressKey,
    setMode,
    setFocus,
    commitValue,
    entryValue,
    describeEntry,
    describeExpression,
    expressionComplete,
    exponentValue,
    splitScientific,
    groupDigits,
    MAX_DIGITS,
    MAX_EXPONENT,
} from './damageEntry';
import { formatBigNumber } from './formatters';

/** Press a sequence of pad keys against a fresh state seeded with `from`. */
const type = (keys, from = 0n, mode = 'decimal') =>
    keys.reduce((state, key) => pressKey(state, key), createEntryState(from, mode));

describe('groupDigits', () => {
    it('groups in threes from the right', () => {
        expect(groupDigits('1048576')).toBe('1 048 576');
        expect(groupDigits('28')).toBe('28');
        expect(groupDigits('1000')).toBe('1 000');
    });

    it('keeps a leading sign outside the grouping', () => {
        expect(groupDigits('-1048576')).toBe('-1 048 576');
    });
});

describe('decimal entry', () => {
    it('replaces the seeded value on the first digit instead of appending', () => {
        expect(commitValue(type(['5'], 28n))).toBe(5n);
    });

    it('appends subsequent digits and the multi-zero keys', () => {
        expect(commitValue(type(['1', '2', '00', '000']))).toBe(1200000n);
    });

    it('does not accumulate leading zeros', () => {
        expect(entryValue(type(['0', '0', '0']))).toBe(0n);
        expect(entryValue(type(['0', '7']))).toBe(7n);
    });

    it('backspaces to zero rather than to an empty readout', () => {
        expect(entryValue(type(['4', '2', '⌫', '⌫']))).toBe(0n);
    });

    it('clears the pending operator on C', () => {
        const state = type(['9', '×', '9', 'C']);
        expect(state.op).toBeNull();
        expect(commitValue(state)).toBe(0n);
    });

    it('ignores the decimal point, since damage is integral', () => {
        expect(commitValue(type(['2', '.', '5']))).toBe(25n);
    });

    it('caps typed length at MAX_DIGITS', () => {
        const state = type(Array.from({ length: MAX_DIGITS + 10 }, () => '9'));
        expect(entryValue(state).toString()).toHaveLength(MAX_DIGITS);
    });
});

describe('decimal arithmetic', () => {
    it('applies each operator', () => {
        expect(commitValue(type(['2', '8', '×', '4', '=']))).toBe(112n);
        expect(commitValue(type(['2', '8', '+', '4', '=']))).toBe(32n);
        expect(commitValue(type(['2', '8', '−', '4', '=']))).toBe(24n);
        expect(commitValue(type(['2', '8', '÷', '4', '=']))).toBe(7n);
    });

    it('truncates division rather than producing a float', () => {
        expect(commitValue(type(['2', '8', '÷', '3', '=']))).toBe(9n);
    });

    it('treats division by zero as a no-op', () => {
        expect(commitValue(type(['2', '8', '÷', '0', '=']))).toBe(28n);
    });

    it('folds a chained operator before starting the next one', () => {
        // 2 × 3 + 4 = 10, not 2 × 7.
        expect(commitValue(type(['2', '×', '3', '+', '4', '=']))).toBe(10n);
    });

    it('commits a pending operator without needing =', () => {
        expect(commitValue(type(['2', '8', '×', '4']))).toBe(112n);
    });

    it('does not re-apply the operator when nothing was typed after it', () => {
        // "28 ×" then Set damage must be 28, not 784.
        expect(commitValue(type(['2', '8', '×']))).toBe(28n);
    });

    it('clamps a negative result to zero', () => {
        expect(commitValue(type(['4', '−', '1', '0', '=']))).toBe(0n);
    });

    it('stays exact past Number.MAX_SAFE_INTEGER', () => {
        // 2^60 doubled ten more times — well beyond float precision.
        const doubled = Array.from({ length: 10 }, () => ['×', '2']).flat();
        const state = type(['1', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', ...doubled, '=']);
        expect(commitValue(state)).toBe(10n ** 17n * 1024n);
    });
});

describe('exponent entry', () => {
    it('builds an exact BigInt from mantissa and exponent', () => {
        expect(exponentValue('1.05', '18')).toBe(1050000000000000000n);
        expect(exponentValue('2.8', '1')).toBe(28n);
        expect(exponentValue('1', '0')).toBe(1n);
    });

    it('reaches magnitudes decimal typing could not', () => {
        expect(exponentValue('1', '619')).toBe(10n ** 619n);
    });

    it('truncates when the exponent cannot absorb the fraction', () => {
        // 1.05 × 10^1 = 10.5 → 10, since damage is integral.
        expect(exponentValue('1.05', '1')).toBe(10n);
    });

    it('treats an empty mantissa as zero', () => {
        expect(exponentValue('', '18')).toBe(0n);
    });

    it('routes digits to the focused field', () => {
        const mantissa = type(['3', '5'], 0n, 'exponent');
        expect(mantissa.mantissa).toBe('35');

        const exponent = pressKey(setFocus(mantissa, 'exponent'), '9');
        expect(exponent.exponent).toBe('9');
        expect(exponent.mantissa).toBe('35');
    });

    it('allows a single decimal point, in the mantissa only', () => {
        const once = type(['1', '.', '0', '5', '.'], 0n, 'exponent');
        expect(once.mantissa).toBe('1.05');

        const inExponent = pressKey(setFocus(once, 'exponent'), '.');
        expect(inExponent.exponent).toBe('0');
    });

    it('refuses digits that would exceed MAX_EXPONENT', () => {
        const state = setFocus(createEntryState(0n, 'exponent'), 'exponent');
        const typed = ['9', '9', '9', '9'].reduce((s, k) => pressKey(s, k), state);
        expect(Number(typed.exponent)).toBeLessThanOrEqual(MAX_EXPONENT);
    });

    it('ignores operators', () => {
        const state = type(['5', '×', '2'], 0n, 'exponent');
        expect(state.mantissa).toBe('52');
    });
});

describe('splitScientific', () => {
    it('keeps three significant digits', () => {
        expect(splitScientific(1048576n)).toEqual({ mantissa: '1.05', exponent: '6' });
        expect(splitScientific(28n)).toEqual({ mantissa: '2.80', exponent: '1' });
        expect(splitScientific(5n)).toEqual({ mantissa: '5.00', exponent: '0' });
    });

    it('renormalises when rounding carries', () => {
        // 999600 rounds to 1000 × 10^3, which must become 1.00 × 10^6.
        expect(splitScientific(999600n)).toEqual({ mantissa: '1.00', exponent: '6' });
    });

    it('handles zero', () => {
        expect(splitScientific(0n)).toEqual({ mantissa: '0', exponent: '0' });
    });
});

describe('mode switching', () => {
    it('carries the typed value into exponent mode', () => {
        const state = setMode(type(['1', '0', '4', '8', '5', '7', '6']), 'exponent');
        expect(state.mantissa).toBe('1.05');
        expect(state.exponent).toBe('6');
    });

    it('resolves a pending operator when switching', () => {
        const state = setMode(type(['2', '8', '×', '4']), 'exponent');
        expect(entryValue(state)).toBe(112n);
    });

    it('carries the exact exponent value back into decimal mode', () => {
        const exponent = type(['1', '2'], 0n, 'exponent');
        const focused = pressKey(setFocus(exponent, 'exponent'), '3');
        const decimal = setMode(focused, 'decimal');
        expect(commitValue(decimal)).toBe(12n * 10n ** 3n);
    });

    it('is a no-op for the current mode', () => {
        const state = type(['7']);
        expect(setMode(state, 'decimal')).toBe(state);
    });
});

describe('describeExpression', () => {
    it('shows nothing until an operator opens an expression', () => {
        expect(describeExpression(type(['2', '8']))).toBe('');
        expect(describeExpression(createEntryState(28n))).toBe('');
    });

    it('grows the line as a multi-step correction is typed', () => {
        expect(describeExpression(type(['2', '8', '×']))).toBe('28 ×');
        expect(describeExpression(type(['2', '8', '×', '2']))).toBe('28 × 2');
        expect(describeExpression(type(['2', '8', '×', '2', '×']))).toBe('28 × 2 ×');
        expect(describeExpression(type(['2', '8', '×', '2', '×', '2']))).toBe('28 × 2 × 2');
    });

    it('does not repeat the running total as an operand', () => {
        // After ×, the readout holds 28 as a result — the line must not read "28 × 28".
        expect(describeExpression(type(['2', '8', '×']))).toBe('28 ×');
    });

    it('ends the line at = and leaves the result to the readout', () => {
        const state = type(['2', '8', '×', '2', '×', '2', '=']);
        expect(describeExpression(state)).toBe('28 × 2 × 2 =');
        expect(expressionComplete(state)).toBe(true);
        expect(commitValue(state)).toBe(112n);
    });

    it('swaps the operator rather than appending when one is pressed twice', () => {
        expect(describeExpression(type(['2', '8', '×', '+']))).toBe('28 +');
        expect(commitValue(type(['2', '8', '×', '+', '4', '=']))).toBe(32n);
    });

    it('folds a chained operator into the running total on the line', () => {
        // 2 × 3 + 4: the line records what was pressed, the readout shows 6 then 10.
        expect(describeExpression(type(['2', '×', '3', '+', '4']))).toBe('2 × 3 + 4');
        expect(commitValue(type(['2', '×', '3', '+', '4', '=']))).toBe(10n);
    });

    it('records a division by zero honestly, even though it is a no-op', () => {
        const state = type(['2', '8', '÷', '0', '=']);
        expect(describeExpression(state)).toBe('28 ÷ 0 =');
        expect(commitValue(state)).toBe(28n);
    });

    it('clears on C', () => {
        expect(describeExpression(type(['2', '8', '×', '2', 'C']))).toBe('');
    });

    it('clears when entry resumes after =', () => {
        expect(describeExpression(type(['2', '8', '×', '2', '=', '5']))).toBe('');
        expect(entryValue(type(['2', '8', '×', '2', '=', '5']))).toBe(5n);
    });

    it('clears when backspace resumes after =', () => {
        const state = type(['2', '8', '×', '2', '=', '⌫']);
        expect(describeExpression(state)).toBe('');
        expect(expressionComplete(state)).toBe(false);
    });

    it('starts a fresh expression when an operator follows a result', () => {
        expect(describeExpression(type(['2', '8', '×', '2', '=', '×']))).toBe('56 ×');
    });

    it('leaves the line empty when = has no operator to resolve', () => {
        expect(describeExpression(type(['2', '8', '=']))).toBe('');
    });

    it('groups operand digits the way the readout does', () => {
        expect(describeExpression(type(['1', '0', '4', '8', '5', '7', '6', '×', '2'])))
            .toBe('1 048 576 × 2');
    });

    it('approximates an operand too long for the line', () => {
        const huge = 10n ** 20n;
        const state = type(['×', '2'], huge);
        expect(describeExpression(state)).toBe(`${formatBigNumber(huge)} × 2`);
        // The value itself stays exact — only the display is approximate.
        expect(commitValue(state)).toBe(huge * 2n);
    });

    it('stays empty in exponent mode, which has no arithmetic', () => {
        expect(describeExpression(type(['5', '×', '2'], 0n, 'exponent'))).toBe('');
    });

    it('clears when switching modes, since the pending operator is resolved', () => {
        const toExponent = setMode(type(['2', '8', '×', '4']), 'exponent');
        expect(describeExpression(toExponent)).toBe('');
        expect(describeExpression(setMode(toExponent, 'decimal'))).toBe('');
    });
});

describe('describeEntry', () => {
    it('groups the exact digits and adds the app-standard approximation', () => {
        const { exact, approx } = describeEntry(type(['1', '0', '4', '8', '5', '7', '6']));
        expect(exact).toBe('1 048 576');
        expect(approx).toBe('1.0M');
    });

    it('elides a readout too long to display', () => {
        const state = createEntryState(10n ** 40n);
        const { exact, digitCount } = describeEntry(state);
        expect(digitCount).toBe(41);
        expect(exact.endsWith(' …')).toBe(true);
    });
});

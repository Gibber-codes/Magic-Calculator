import { formatBigNumber } from './formatters';

/**
 * Numeric entry model for the damage keypad (see DamageKeypad.jsx).
 *
 * Damage in this app is a BigInt — combos routinely exceed
 * Number.MAX_SAFE_INTEGER — so every value here stays a BigInt and no
 * intermediate ever passes through Number. Two entry modes:
 *
 *  - 'decimal'  — plain digits plus × ÷ + − and =, for ordinary corrections.
 *  - 'exponent' — mantissa × 10^n, for combo-scale numbers where typing the
 *                 exact digits is not realistic.
 *
 * The caps are guard rails, not style choices: 10n ** 100000n will lock up the
 * tab, so exponents are bounded well above the ~10^619 that a 2^2058 token
 * stack produces.
 */

export const MAX_DIGITS = 40;
export const MAX_EXPONENT = 1000;
export const MAX_MANTISSA_DIGITS = 12;

/** Longest run of exact digits shown before the readout is elided. */
const MAX_DISPLAY_DIGITS = 18;

export const OPERATORS = ['×', '÷', '+', '−'];

/** Pad layout, row-major, exactly as designed. */
export const PAD_KEYS = [
    '7', '8', '9', '⌫',
    '4', '5', '6', 'C',
    '1', '2', '3', '000',
    '0', '00', '.', '=',
];

/** Keys styled as controls rather than digits. */
export const ACCENT_KEYS = new Set(['⌫', 'C', '=']);

const toBigInt = (value) => {
    if (typeof value === 'bigint') return value;
    if (value === null || value === undefined || value === '') return 0n;
    try {
        return BigInt(typeof value === 'number' ? Math.trunc(value) : value);
    } catch {
        return 0n;
    }
};

const clampNonNegative = (value) => (value < 0n ? 0n : value);

/** "1048576" -> "1 048 576". Operates on digit strings, sign preserved. */
export const groupDigits = (digits) => {
    const str = String(digits);
    const negative = str.startsWith('-');
    const body = negative ? str.slice(1) : str;
    return (negative ? '-' : '') + body.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
};

/**
 * Split a BigInt into a 3-significant-digit mantissa and a power of ten, so
 * switching into exponent mode starts from the value already on screen.
 */
export const splitScientific = (value) => {
    const v = toBigInt(value);
    if (v <= 0n) return { mantissa: '0', exponent: '0' };

    const digits = v.toString();
    let exponent = digits.length - 1;

    // Round the first four digits down to three: "1048" -> 104.8 -> 105.
    let scaled = Math.round(Number(digits.slice(0, 4).padEnd(4, '0')) / 10);
    if (scaled >= 1000) {
        // Rounding carried (999.6 -> 1000); renormalise to 1.00 × 10^(n+1).
        scaled = 100;
        exponent += 1;
    }

    return {
        mantissa: `${Math.floor(scaled / 100)}.${String(scaled % 100).padStart(2, '0')}`,
        exponent: String(Math.min(exponent, MAX_EXPONENT)),
    };
};

/** Exact BigInt for a mantissa/exponent pair. Fractional results truncate. */
export const exponentValue = (mantissa, exponent) => {
    const [intPart, fracPart = ''] = String(mantissa ?? '0').split('.');
    const digits = `${intPart}${fracPart}`.replace(/\D/g, '');
    if (!digits) return 0n;

    const base = BigInt(digits);
    const exp = Math.min(MAX_EXPONENT, Number.parseInt(exponent || '0', 10) || 0);
    const shift = exp - fracPart.length;

    return shift >= 0 ? base * 10n ** BigInt(shift) : base / 10n ** BigInt(-shift);
};

const applyOp = (acc, op, operand) => {
    switch (op) {
        case '×': return acc * operand;
        // Integer damage: truncating division, and a no-op rather than a throw on ÷0.
        case '÷': return operand === 0n ? acc : acc / operand;
        case '+': return acc + operand;
        case '−': return acc - operand;
        default: return operand;
    }
};

/**
 * @param {bigint|number|string} initialValue seed shown when the pad opens
 * @param {'decimal'|'exponent'} mode
 */
export const createEntryState = (initialValue = 0n, mode = 'decimal') => {
    const value = toBigInt(initialValue);
    const state = {
        mode,
        entry: value.toString(),
        // `fresh` marks the readout as a result rather than something typed, so
        // the next digit replaces it instead of appending.
        fresh: true,
        acc: null,
        op: null,
        mantissa: '0',
        exponent: '0',
        focus: 'mantissa',
    };
    return mode === 'exponent' ? { ...state, ...splitScientific(value) } : state;
};

/** The value currently on the readout, ignoring any pending operator. */
export const entryValue = (state) => (
    state.mode === 'exponent'
        ? exponentValue(state.mantissa, state.exponent)
        : toBigInt(state.entry)
);

/**
 * The value to hand back on "Set damage": resolves a pending operator and
 * clamps to zero, since damage is never negative.
 */
export const commitValue = (state) => {
    const operand = entryValue(state);
    const hasPending = state.mode === 'decimal' && state.op !== null && state.acc !== null && !state.fresh;
    return clampNonNegative(hasPending ? applyOp(state.acc, state.op, operand) : operand);
};

const appendDigits = (state, digits) => {
    const base = state.fresh || state.entry === '0' ? '' : state.entry;
    let next = (base + digits).replace(/^0+(?=\d)/, '');
    if (next === '') next = '0';
    if (next.length > MAX_DIGITS) next = next.slice(0, MAX_DIGITS);
    return { ...state, entry: next, fresh: false };
};

const pressDecimalKey = (state, key) => {
    if (key === 'C') return { ...state, entry: '0', fresh: true, acc: null, op: null };

    if (key === '⌫') {
        const trimmed = state.fresh ? '0' : state.entry.slice(0, -1);
        return { ...state, entry: trimmed === '' || trimmed === '-' ? '0' : trimmed, fresh: false };
    }

    if (OPERATORS.includes(key)) {
        const operand = entryValue(state);
        // Chained operators fold the previous one first: 2 × 3 + → shows 6.
        const acc = state.op !== null && state.acc !== null && !state.fresh
            ? applyOp(state.acc, state.op, operand)
            : operand;
        return { ...state, acc, op: key, entry: acc.toString(), fresh: true };
    }

    if (key === '=') {
        if (state.op === null || state.acc === null) return { ...state, fresh: true };
        const result = applyOp(state.acc, state.op, entryValue(state));
        return { ...state, entry: result.toString(), acc: null, op: null, fresh: true };
    }

    // Damage is integral, so the decimal point is inert here; it belongs to the
    // exponent mode's mantissa.
    if (key === '.') return state;

    return /^\d{1,3}$/.test(key) ? appendDigits(state, key) : state;
};

const pressExponentKey = (state, key) => {
    if (key === 'C') return { ...state, mantissa: '0', exponent: '0' };

    const field = state.focus === 'exponent' ? 'exponent' : 'mantissa';

    if (key === '⌫') {
        const trimmed = state[field].slice(0, -1);
        return { ...state, [field]: trimmed === '' ? '0' : trimmed };
    }

    if (key === '.') {
        if (field !== 'mantissa' || state.mantissa.includes('.')) return state;
        return { ...state, mantissa: `${state.mantissa}.` };
    }

    // No operator arithmetic in exponent mode — the mantissa/exponent split is
    // the whole interaction.
    if (OPERATORS.includes(key) || key === '=') return state;
    if (!/^\d{1,3}$/.test(key)) return state;

    if (field === 'exponent') {
        const next = ((state.exponent === '0' ? '' : state.exponent) + key).replace(/^0+(?=\d)/, '') || '0';
        return Number(next) > MAX_EXPONENT ? state : { ...state, exponent: next };
    }

    const next = ((state.mantissa === '0' ? '' : state.mantissa) + key).replace(/^0+(?=\d)/, '') || '0';
    return next.replace('.', '').length > MAX_MANTISSA_DIGITS ? state : { ...state, mantissa: next };
};

/** Apply one pad key. Pure: returns the next state. */
export const pressKey = (state, key) => (
    state.mode === 'exponent' ? pressExponentKey(state, key) : pressDecimalKey(state, key)
);

/** Switch entry mode, carrying the current value across. */
export const setMode = (state, mode) => {
    if (mode === state.mode) return state;
    const value = commitValue(state);
    const base = { ...state, mode, acc: null, op: null };

    return mode === 'exponent'
        ? { ...base, ...splitScientific(value), focus: 'mantissa' }
        : { ...base, entry: value.toString(), fresh: true };
};

export const setFocus = (state, focus) => ({ ...state, focus });

/** Readout strings for the display: exact digits (elided if long) + approximation. */
export const describeEntry = (state) => {
    const value = entryValue(state);
    const digits = value.toString();
    const elided = digits.length > MAX_DISPLAY_DIGITS;

    return {
        value,
        exact: groupDigits(elided ? digits.slice(0, MAX_DISPLAY_DIGITS) : digits) + (elided ? ' …' : ''),
        approx: formatBigNumber(value),
        digitCount: digits.length,
    };
};

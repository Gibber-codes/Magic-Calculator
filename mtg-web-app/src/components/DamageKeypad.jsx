import React, { useMemo, useState } from 'react';
import { Check, X } from 'lucide-react';
import {
    PAD_KEYS,
    ACCENT_KEYS,
    OPERATORS,
    createEntryState,
    pressKey,
    setMode,
    setFocus,
    commitValue,
    describeEntry,
    describeExpression,
} from '../utils/damageEntry';
import { formatBigNumber } from '../utils/formatters';

const PadKey = ({ label, onPress, disabled = false, compact }) => {
    const accent = ACCENT_KEYS.has(label);
    return (
        <button
            type="button"
            onClick={() => onPress(label)}
            disabled={disabled}
            aria-label={label === '⌫' ? 'Backspace' : label === 'C' ? 'Clear' : label}
            className={`flex items-center justify-center rounded-lg border font-mono font-bold transition-all active:scale-95
                ${compact ? 'h-[26px] text-[14px]' : 'h-[42px] text-[17px]'}
                ${accent
                    ? 'bg-slate-800/70 border-slate-600/60'
                    : 'bg-slate-700/85 border-slate-500/35'}
                ${disabled
                    ? 'text-slate-600 cursor-not-allowed active:scale-100'
                    : label === '='
                        ? 'text-emerald-300 hover:border-emerald-400/60'
                        : accent
                            ? 'text-slate-400 hover:text-white'
                            : 'text-white hover:border-slate-400/60'}`}
        >
            {label}
        </button>
    );
};

const OperatorKey = ({ label, active, onPress, compact }) => (
    <button
        type="button"
        onClick={() => onPress(label)}
        className={`flex-1 rounded-lg border font-mono font-bold transition-all active:scale-95 ${compact ? 'py-1 text-[15px]' : 'py-1.5 text-base'}
            ${active
                ? 'bg-amber-500/30 border-amber-400 text-amber-200'
                : 'bg-amber-950/45 border-amber-500/50 text-amber-300 hover:border-amber-400'}`}
    >
        {label}
    </button>
);

/**
 * Keypad for correcting a damage number by hand.
 *
 * Two entry modes share one pad: plain digits with × ÷ + − for ordinary
 * corrections, and mantissa × 10ⁿ for combo-scale numbers where typing the
 * exact digits is not realistic. All arithmetic is BigInt (see damageEntry.js);
 * the readout carries the exact value plus the app's standard approximation and
 * the value being replaced.
 *
 * Renders its own scrim, dimmed rather than opaque, so the summary behind stays
 * legible — you can still see which number you are editing. Anchored bottom
 * right in landscape, centred in portrait. Landscape phones are only ~390px
 * tall, so the landscape variant is deliberately compact: every key and both
 * footer buttons must be reachable without scrolling.
 *
 * `initialOperator` opens the pad mid-expression — '−' for "subtract what got
 * blocked", so the player types only the amount and the running expression reads
 * 62 − 14. It is the same key press the pad would make, so nothing about the
 * entry model is special-cased.
 */
const DamageKeypad = ({
    label = 'Damage',
    initialValue = 0n,
    previousValue = null,
    initialOperator = null,
    commitLabel = 'Set damage',
    onCommit,
    onCancel,
    isLandscape = false,
}) => {
    // Seeded once per mount. The gate at the bottom of this file keeps the pad
    // unmounted while closed, so each open re-seeds from the current damage value.
    const [state, setState] = useState(() => {
        const seeded = createEntryState(initialValue);
        return initialOperator ? pressKey(seeded, initialOperator) : seeded;
    });

    const readout = useMemo(() => describeEntry(state), [state]);
    // '' until an operator opens an expression, and always '' in exponent mode.
    const expression = useMemo(() => describeExpression(state), [state]);
    const isExponent = state.mode === 'exponent';

    const handleKey = (key) => setState((s) => pressKey(s, key));

    return (
        <>
            {/* Dimmed, lightly blurred battlefield — the strip stays readable behind. */}
            <div
                className="fixed inset-0 z-[85] bg-black/55 backdrop-blur-[2px] animate-in fade-in duration-150"
                onClick={onCancel}
            />

            <div
                role="dialog"
                aria-label={`Edit ${label}`}
                className={`fixed z-[90] flex w-[320px] max-w-[calc(100vw-2rem)] flex-col overflow-y-auto rounded-2xl border border-slate-700/80 bg-[#0b1220] shadow-2xl touch-scroll animate-in fade-in slide-in-from-bottom-2 duration-200
                    ${isLandscape
                        ? 'right-4 bottom-[3.75rem] max-h-[calc(100dvh-4.5rem)] gap-1 p-2.5'
                        : 'left-1/2 -translate-x-1/2 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] max-h-[calc(100dvh-7rem)] gap-1.5 p-3'}`}
            >
                {/* Header — what is being edited, and how digits are being entered.
                    The mode switch shares this row: on a 390px-tall landscape phone
                    a row of its own costs more height than the panel has. */}
                <div className="flex shrink-0 items-center justify-between gap-2">
                    <span className="truncate text-[10px] font-bold uppercase tracking-[0.15em] text-red-300">
                        {label}
                    </span>
                    <div className="flex shrink-0 gap-0.5 rounded-lg bg-black/40 p-0.5">
                        {[
                            { mode: 'decimal', label: 'Digits' },
                            { mode: 'exponent', label: '×10ⁿ' },
                        ].map((option) => (
                            <button
                                key={option.mode}
                                type="button"
                                onClick={() => setState((s) => setMode(s, option.mode))}
                                className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition-colors
                                    ${state.mode === option.mode
                                        ? 'bg-slate-700/80 text-white'
                                        : 'text-slate-500 hover:text-slate-300'}`}
                            >
                                {option.label}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Readout. The sub-line carries the approximation, the previous
                    value, and (in exponent mode) the exact BigInt being built. */}
                {isExponent ? (
                    <div className="shrink-0 rounded-xl border border-slate-700/80 bg-black px-3 py-1.5">
                        <div className="flex gap-1.5">
                            <button
                                type="button"
                                onClick={() => setState((s) => setFocus(s, 'mantissa'))}
                                className="min-w-0 flex-1 text-right"
                            >
                                {/* The Edit buttons below name these fields too, so the
                                    mini-labels are dropped where height is scarce. */}
                                {!isLandscape && <div className="text-[9px] uppercase tracking-[0.14em] text-slate-600">Mantissa</div>}
                                <div className={`truncate font-mono font-bold leading-[1.15] ${isLandscape ? 'text-[22px]' : 'text-[28px]'} ${state.focus === 'mantissa' ? 'text-white' : 'text-slate-400'}`}>
                                    {state.mantissa}
                                </div>
                            </button>
                            <div className={`flex items-end pb-[3px] font-mono font-bold text-slate-600 ${isLandscape ? 'text-[17px]' : 'text-[22px]'}`}>×10</div>
                            <button
                                type="button"
                                onClick={() => setState((s) => setFocus(s, 'exponent'))}
                                className="w-[70px] shrink-0 text-right"
                            >
                                {!isLandscape && <div className="text-[9px] uppercase tracking-[0.14em] text-slate-600">Exponent</div>}
                                <div className={`truncate font-mono font-bold leading-[1.15] ${isLandscape ? 'text-[22px]' : 'text-[28px]'} ${state.focus === 'exponent' ? 'text-amber-300' : 'text-slate-500'}`}>
                                    {state.exponent}
                                </div>
                            </button>
                        </div>
                        <div className="mt-0.5 flex items-baseline justify-between gap-2 border-t border-slate-800 pt-1">
                            <span className="shrink-0 text-[9px] text-slate-600">BigInt</span>
                            <span className="truncate font-mono text-[10px] text-slate-500">{readout.exact}</span>
                        </div>
                    </div>
                ) : (
                    <div className="shrink-0 rounded-xl border border-slate-700/80 bg-black px-3 py-1.5 text-right">
                        {/* Running expression, so a multi-step correction can be
                            audited before it is committed. Portrait has room for a
                            line of its own; landscape does not — at 375px tall the
                            panel has only a few px of slack, so there the expression
                            takes over the "was" slot below rather than adding height.
                            Either way it is only rendered once an operator opens an
                            expression. */}
                        {expression && !isLandscape && (
                            <div className="flex justify-end overflow-hidden font-mono text-[10px] leading-[1.35] text-slate-500">
                                <span className="whitespace-nowrap">{expression}</span>
                            </div>
                        )}
                        <div className="truncate font-mono text-[21px] font-bold leading-[1.1] tracking-[-0.02em] text-white">
                            {readout.exact}
                        </div>
                        <div className="mt-px flex items-baseline justify-between gap-2 font-mono text-[10px] text-slate-500">
                            {expression && isLandscape ? (
                                // Clipped at its oldest end, so the keys just pressed
                                // stay visible. "was" returns when the line clears.
                                <span className="flex min-w-0 flex-1 justify-end overflow-hidden">
                                    <span className="whitespace-nowrap">{expression}</span>
                                </span>
                            ) : previousValue !== null ? (
                                <span className="shrink-0">was {formatBigNumber(previousValue)}</span>
                            ) : <span />}
                            <span className="shrink-0">≈ {readout.approx}</span>
                        </div>
                    </div>
                )}

                {/* Operators (digits mode) or field selectors (exponent mode). */}
                {isExponent ? (
                    <div className="flex shrink-0 gap-1.5">
                        {[
                            { field: 'mantissa', label: 'Edit mantissa' },
                            { field: 'exponent', label: 'Edit exponent' },
                        ].map((option) => (
                            <button
                                key={option.field}
                                type="button"
                                onClick={() => setState((s) => setFocus(s, option.field))}
                                className={`flex-1 rounded-lg border text-[11px] font-bold transition-all active:scale-95 ${isLandscape ? 'py-1' : 'py-1.5'}
                                    ${state.focus === option.field
                                        ? 'border-amber-500/55 bg-amber-950/50 text-amber-300'
                                        : 'border-slate-600/60 bg-slate-800/85 text-slate-200 hover:border-slate-400/60'}`}
                            >
                                {option.label}
                            </button>
                        ))}
                    </div>
                ) : (
                    <div className="flex shrink-0 gap-1.5">
                        {OPERATORS.map((op) => (
                            <OperatorKey
                                key={op}
                                label={op}
                                active={state.op === op}
                                onPress={handleKey}
                                compact={isLandscape}
                            />
                        ))}
                    </div>
                )}

                {/* Pad — shrink-0 so it is never the thing that gets clipped. */}
                <div className={`grid shrink-0 grid-cols-4 ${isLandscape ? 'gap-1' : 'gap-1.5'}`}>
                    {PAD_KEYS.map((key) => (
                        <PadKey
                            key={key}
                            label={key}
                            onPress={handleKey}
                            compact={isLandscape}
                            // The decimal point is only meaningful in a mantissa; `=`
                            // only in the arithmetic mode.
                            disabled={isExponent
                                ? (key === '=' || (key === '.' && state.focus !== 'mantissa'))
                                : key === '.'}
                        />
                    ))}
                </div>

                {/* Footer */}
                <div className={`grid shrink-0 grid-cols-2 ${isLandscape ? 'gap-1' : 'gap-1.5'}`}>
                    <button
                        type="button"
                        onClick={onCancel}
                        className={`flex items-center justify-center gap-1.5 rounded-lg border border-red-500/60 bg-red-950/30 text-[13px] font-bold text-red-300 transition-all active:scale-95 hover:border-red-400 ${isLandscape ? 'h-[36px]' : 'h-[42px]'}`}
                    >
                        <X className="h-4 w-4" />
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={() => onCommit?.(commitValue(state))}
                        className={`flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/60 bg-emerald-950/50 text-[13px] font-bold text-emerald-300 transition-all active:scale-95 hover:border-emerald-400 ${isLandscape ? 'h-[36px]' : 'h-[42px]'}`}
                    >
                        <Check className="h-4 w-4" />
                        {commitLabel}
                    </button>
                </div>
            </div>
        </>
    );
};

/**
 * Mount gate: keeping the pad unmounted while closed means each open remounts
 * it, so the entry state re-seeds from the current damage value.
 */
const DamageKeypadGate = ({ isOpen, ...props }) => (isOpen ? <DamageKeypad {...props} /> : null);

export default DamageKeypadGate;

import React from 'react';
import { Minus, Plus, Swords } from 'lucide-react';
import { formatBigNumber } from '../utils/formatters';

/**
 * Who the next tapped creature attacks.
 *
 * Declare Attackers is a two-part choice in a multiplayer pod: pick an opponent,
 * then tap the creatures aimed at them, and repeat. This is the opponent half —
 * the selected chip is where subsequent taps land, and each chip carries what is
 * already committed to it so the split is legible without leaving the step.
 *
 * The pod size lives here too: it is the one moment in the turn where the number
 * of opponents actually matters.
 */
const AttackTargetPicker = ({
    rows = [],
    activeId = null,
    onSelect,
    onAddOpponent,
    onRemoveOpponent,
    canAddOpponent = true,
    canRemoveOpponent = true
}) => {
    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.15em] text-red-300">
                    <Swords className="h-3 w-3" />
                    Attacking
                </span>
                {/* Pod size. Removing an opponent re-aims its attackers rather
                    than dropping them (see resolveAttackTarget). */}
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={onRemoveOpponent}
                        disabled={!canRemoveOpponent}
                        aria-label="Remove an opponent"
                        className={`flex h-6 w-6 items-center justify-center rounded-md border transition-colors
                            ${canRemoveOpponent
                                ? 'border-slate-600/60 bg-slate-800/80 text-slate-300 hover:border-slate-400'
                                : 'cursor-not-allowed border-slate-700/50 bg-slate-900/50 text-slate-600'}`}
                    >
                        <Minus className="h-3 w-3" />
                    </button>
                    <span className="min-w-[1.25rem] text-center font-mono text-xs font-semibold text-slate-400">
                        {rows.length}
                    </span>
                    <button
                        type="button"
                        onClick={onAddOpponent}
                        disabled={!canAddOpponent}
                        aria-label="Add an opponent"
                        className={`flex h-6 w-6 items-center justify-center rounded-md border transition-colors
                            ${canAddOpponent
                                ? 'border-slate-600/60 bg-slate-800/80 text-slate-300 hover:border-slate-400'
                                : 'cursor-not-allowed border-slate-700/50 bg-slate-900/50 text-slate-600'}`}
                    >
                        <Plus className="h-3 w-3" />
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
                {rows.map((row) => {
                    const isActive = row.id === activeId;
                    const hasAttackers = row.count > 0n;

                    return (
                        <button
                            key={row.id}
                            type="button"
                            onClick={() => onSelect?.(row.id)}
                            aria-pressed={isActive}
                            className={`flex flex-col items-center justify-center gap-0.5 rounded-[10px] border py-1.5 transition-all active:scale-95
                                ${isActive
                                    ? 'border-red-400 bg-red-950/45 ring-[3px] ring-red-400/20'
                                    : hasAttackers
                                        ? 'border-slate-500/70 bg-slate-800/70 hover:border-slate-400'
                                        : 'border-slate-600/60 bg-slate-800/40 hover:border-slate-500'}`}
                        >
                            <span className={`text-[11px] font-semibold leading-none ${isActive ? 'text-red-300' : 'text-slate-400'}`}>
                                {row.name}
                            </span>
                            {/* Damage, not creature count — it is the number the
                                player is actually tracking. */}
                            <span className={`font-mono text-[13px] font-bold leading-none tabular-nums ${hasAttackers ? 'text-white' : 'text-slate-600'}`}>
                                {formatBigNumber(row.power)}
                            </span>
                            <span className={`text-[9px] leading-none ${hasAttackers ? 'text-slate-500' : 'text-transparent'}`}>
                                {formatBigNumber(row.count)} atk
                            </span>
                        </button>
                    );
                })}
            </div>
        </div>
    );
};

export default AttackTargetPicker;

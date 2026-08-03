import React from 'react';
import { Pencil, RotateCcw } from 'lucide-react';
import { formatBigNumber } from '../utils/formatters';

/**
 * Per-opponent damage rows: who is taking how much, which one is selected, and
 * a tappable number that opens the keypad on that opponent's total.
 *
 * This is the dock-friendly form of the mockup's horizontal damage strip — the
 * landscape dock is a ~300px right-hand overlay and combo totals are long, so
 * the chips stack vertically and give the number room instead of truncating it.
 * The chip styling (mono numerals, red accent on the selected row, muted slate
 * on the rest) is the strip's.
 *
 * Used during Declare Blockers (select an opponent, subtract what got blocked)
 * and again in the Combat Damage summary.
 */
const OpponentDamageStrip = ({
    rows = [],
    activeId = null,
    onSelect,
    onEdit,
    onReset,
    editable = true,
    compact = false
}) => {
    if (rows.length === 0) return null;

    return (
        <div className={`flex flex-col ${compact ? 'gap-1' : 'gap-1.5'}`}>
            {rows.map((row) => {
                const isActive = row.id === activeId;
                const isZero = row.value === 0n;

                return (
                    <div
                        key={row.id}
                        className={`flex items-stretch gap-1 rounded-[10px] border transition-all
                            ${isActive
                                ? 'border-red-400 bg-red-950/45 ring-[3px] ring-red-400/20'
                                : 'border-slate-600/60 bg-slate-800/50 hover:border-slate-500'}`}
                    >
                        {/* Selecting an opponent is what the keypad and the next
                            tapped creature act on, so the whole label is the hit area. */}
                        <button
                            type="button"
                            onClick={() => onSelect?.(row.id)}
                            className={`flex min-w-0 flex-1 items-center gap-2 rounded-l-[9px] px-3 text-left ${compact ? 'h-9' : 'h-10'}`}
                        >
                            <span className={`shrink-0 text-xs font-semibold ${isActive ? 'text-red-300' : 'text-slate-400'}`}>
                                {row.name}
                            </span>
                            {row.attackerCount > 0n && (
                                <span className="truncate text-[10px] text-slate-500">
                                    {formatBigNumber(row.attackerCount)} attacking
                                </span>
                            )}
                        </button>

                        {/* Revert sits between label and number so the number keeps
                            its position as rows gain and lose the Edited state. */}
                        {row.isEdited && onReset && (
                            <button
                                type="button"
                                onClick={() => onReset(row.id)}
                                title={`Revert to the calculated ${formatBigNumber(row.calculated)}`}
                                aria-label={`Revert ${row.name} to the calculated damage`}
                                className="flex shrink-0 items-center gap-1 self-center rounded border border-amber-500/40 bg-amber-950/40 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-400/90 transition-colors hover:border-amber-400 hover:text-amber-300"
                            >
                                Edited
                                <RotateCcw className="h-2.5 w-2.5" />
                            </button>
                        )}

                        {editable && onEdit ? (
                            <button
                                type="button"
                                onClick={() => {
                                    onSelect?.(row.id);
                                    onEdit(row.id);
                                }}
                                aria-label={`Edit damage to ${row.name}`}
                                className={`flex shrink-0 items-center gap-1.5 rounded-r-[9px] pl-2 pr-2.5 transition-colors hover:bg-white/5 active:scale-95 ${compact ? 'h-9' : 'h-10'}`}
                            >
                                <span className={`font-mono text-[17px] font-bold tabular-nums ${isZero ? 'text-slate-500' : 'text-white'}`}>
                                    {formatBigNumber(row.value)}
                                </span>
                                <Pencil className="h-3 w-3 shrink-0 text-red-400/60" />
                            </button>
                        ) : (
                            <span className={`flex shrink-0 items-center pr-3 pl-2 font-mono text-[17px] font-bold tabular-nums ${compact ? 'h-9' : 'h-10'} ${isZero ? 'text-slate-500' : 'text-white'}`}>
                                {formatBigNumber(row.value)}
                            </span>
                        )}
                    </div>
                );
            })}
        </div>
    );
};

export default OpponentDamageStrip;

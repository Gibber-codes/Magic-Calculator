import React from 'react';
import { Zap, X, Pencil, RotateCcw } from 'lucide-react';
import { calculateCardStats } from '../utils/cardUtils';
import { formatBigNumber } from '../utils/formatters';

/**
 * Combat Summary Panel
 * Displays a breakdown of unblocked attackers and total damage during Combat Damage step.
 *
 * The total is normally derived from the attacker list. `overrideTotal` lets the
 * player correct it by hand (via DamageKeypad) — for effects the engine cannot
 * parse — in which case the total is marked as edited, since it no longer
 * matches the breakdown above it.
 */
const CombatSummaryPanel = ({
    cards,
    isVisible,
    onClose,
    variant = 'floating',
    overrideTotal = null,
    onEditTotal = null,
    onResetTotal = null,
}) => {
    if (!isVisible) return null;

    // Filter for unblocked attackers
    const unblockedAttackers = cards.filter(c =>
        c.attacking === true &&
        c.isBlocked !== true &&
        c.zone === 'battlefield'
    );

    // Calculate damage for each attacker and group by name + power
    const groupedAttackers = unblockedAttackers.reduce((acc, attacker) => {
        const stats = calculateCardStats(attacker, cards);
        const power = Math.max(0, stats.power);
        const count = attacker.isVirtualStack ? BigInt(attacker.virtualStackSize || 0n) : 1n;
        const key = `${attacker.name}-${power}`;

        if (!acc[key]) {
            acc[key] = {
                name: attacker.name,
                power: power,
                count: 0n,
                totalPower: 0n,
                art: attacker.art_crop || attacker.image_normal
            };
        }
        acc[key].count += count;
        acc[key].totalPower += BigInt(power) * count;
        return acc;
    }, {});

    const attackerDetails = Object.values(groupedAttackers);

    // Total damage (using BigInt for max precision)
    const calculatedTotalBig = attackerDetails.reduce((sum, a) => sum + a.totalPower, 0n);
    const isEdited = overrideTotal !== null && overrideTotal !== calculatedTotalBig;
    const totalDamageBig = overrideTotal !== null ? overrideTotal : calculatedTotalBig;
    const totalDamage = formatBigNumber(totalDamageBig);

    // 'dock' renders in-flow inside the landscape RightDock; 'floating' keeps
    // the legacy centered overlay for portrait.
    const isDock = variant === 'dock';

    return (
        <div
            className={isDock
                ? 'w-full animate-in fade-in duration-300'
                : 'fixed left-1/2 -translate-x-1/2 z-[60] animate-in slide-in-from-bottom duration-300'}
            style={isDock ? undefined : { bottom: 'calc(7rem + env(safe-area-inset-bottom))' }}
        >
            <div className={`bg-slate-900/95 backdrop-blur-md rounded-xl border border-red-500/50 shadow-2xl overflow-hidden ${isDock ? 'w-full' : 'min-w-[280px] max-w-[400px]'}`}>
                {/* Header */}
                <div className="flex items-center justify-between px-4 py-3 bg-red-900/30 border-b border-red-500/30">
                    <div className="flex items-center gap-2">
                        <Zap className="w-6 h-6 text-red-400" />
                        <h2 className="text-white font-bold text-lg">Combat Damage</h2>
                    </div>
                    {onClose && (
                        <button
                            onClick={onClose}
                            className="text-gray-400 hover:text-white transition-colors"
                        >
                            <X className="w-5 h-5" />
                        </button>
                    )}
                </div>

                {/* Attacker List */}
                <div className="px-4 py-3 max-h-[200px] overflow-y-auto">
                    {attackerDetails.length === 0 ? (
                        <p className="text-gray-400 text-sm italic text-center py-2">
                            No unblocked attackers
                        </p>
                    ) : (
                        <ul className="space-y-2">
                            {attackerDetails.map((attacker, idx) => (
                                <li
                                    key={`${attacker.name}-${attacker.power}-${idx}`}
                                    className="flex items-center justify-between text-sm"
                                >
                                    <div className="flex items-center gap-2">
                                        {attacker.art && (
                                            <img
                                                src={attacker.art}
                                                alt=""
                                                className="w-8 h-8 rounded object-cover border border-slate-600"
                                            />
                                        )}
                                        <div className="flex flex-col justify-center">
                                            <span className="text-sm font-medium text-gray-200">
                                                {formatBigNumber(attacker.count)} × {attacker.power}
                                            </span>
                                        </div>
                                    </div>
                                    <span className="text-red-400 font-bold">
                                        {formatBigNumber(attacker.totalPower)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>

                {/* Total — tappable to correct by hand when onEditTotal is supplied */}
                <div className="flex items-center justify-between px-4 py-3 bg-red-900/20 border-t border-red-500/30">
                    <div className="flex items-center gap-2">
                        <span className="text-gray-300 font-medium">Total Damage</span>
                        {isEdited && (
                            onResetTotal ? (
                                <button
                                    onClick={onResetTotal}
                                    title={`Revert to the calculated ${formatBigNumber(calculatedTotalBig)}`}
                                    className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-400/90 bg-amber-950/40 border border-amber-500/40 rounded px-1.5 py-0.5 transition-colors hover:border-amber-400 hover:text-amber-300"
                                >
                                    Edited
                                    <RotateCcw className="w-2.5 h-2.5" />
                                </button>
                            ) : (
                                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400/90 bg-amber-950/40 border border-amber-500/40 rounded px-1.5 py-0.5">
                                    Edited
                                </span>
                            )
                        )}
                    </div>
                    {onEditTotal ? (
                        <button
                            onClick={() => onEditTotal(totalDamageBig)}
                            aria-label="Edit total damage"
                            className="flex items-center gap-1.5 -mr-1 px-2 py-0.5 rounded-lg text-red-400 font-bold text-xl transition-colors hover:bg-red-500/10 active:scale-95"
                        >
                            {totalDamage}
                            <Pencil className="w-3.5 h-3.5 text-red-400/60" />
                        </button>
                    ) : (
                        <span className="text-red-400 font-bold text-xl">
                            {totalDamage}
                        </span>
                    )}
                </div>
            </div>
        </div>
    );
};

export default CombatSummaryPanel;

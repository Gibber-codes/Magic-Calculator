import React from 'react';
import { Zap, X } from 'lucide-react';
import { formatBigNumber } from '../utils/formatters';
import OpponentDamageStrip from './OpponentDamageStrip';

/**
 * Combat Summary Panel
 * Displays what each opponent is taking during the Combat Damage step.
 *
 * The strip carries every opponent — selectable, and each total tappable to
 * correct by hand via DamageKeypad for effects the engine cannot parse. The
 * breakdown below belongs to the selected opponent only: the landscape dock is
 * ~300px wide, so listing every attacker of every opponent at once would push
 * the totals off screen. A corrected total is marked as edited, since it no
 * longer matches the breakdown.
 *
 * @param {Object} opponentDamage - result of combatUtils.buildOpponentDamage
 */
const CombatSummaryPanel = ({
    opponentDamage,
    isVisible,
    onClose,
    variant = 'floating',
    activeOpponentId = null,
    onSelectOpponent = null,
    onEditTotal = null,
    onResetTotal = null,
}) => {
    if (!isVisible) return null;

    const { rows = [], total = 0n, calculatedTotal = 0n } = opponentDamage || {};

    const selectedRow = rows.find(r => r.id === activeOpponentId) || rows[0] || null;
    // With one opponent the strip row already is the total.
    const showPodTotal = rows.length > 1;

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

                {/* Per-opponent totals */}
                <div className="px-3 py-3">
                    <OpponentDamageStrip
                        rows={rows}
                        activeId={selectedRow?.id ?? null}
                        onSelect={onSelectOpponent}
                        onEdit={onEditTotal ? (id) => onEditTotal(id) : null}
                        onReset={onResetTotal}
                        compact={isDock}
                    />
                </div>

                {/* Pod-wide total. Above the breakdown deliberately: on a 390px-tall
                    landscape phone the dock scrolls, and the aggregate is the number
                    the player is reading out loud — it must not be the thing that
                    falls below the fold. */}
                {showPodTotal && (
                    <div className="flex items-center justify-between px-4 py-2.5 bg-red-900/20 border-t border-red-500/30">
                        <span className="text-gray-300 font-medium">All opponents</span>
                        <span
                            className="text-red-400 font-bold text-xl tabular-nums"
                            title={total !== calculatedTotal ? `Calculated ${formatBigNumber(calculatedTotal)} before corrections` : undefined}
                        >
                            {formatBigNumber(total)}
                        </span>
                    </div>
                )}

                {/* Breakdown for the selected opponent */}
                <div className="px-4 pb-3 max-h-[160px] overflow-y-auto border-t border-slate-700/50 pt-2.5">
                    {!selectedRow || selectedRow.attackers.length === 0 ? (
                        <p className="text-gray-400 text-sm italic text-center py-1">
                            {rows.length > 1
                                ? `No unblocked attackers on ${selectedRow?.name || 'this opponent'}`
                                : 'No unblocked attackers'}
                        </p>
                    ) : (
                        <>
                            {rows.length > 1 && (
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                                    Attacking {selectedRow.name}
                                </div>
                            )}
                            <ul className="space-y-2">
                                {selectedRow.attackers.map((attacker, idx) => (
                                    <li
                                        key={`${attacker.name}-${attacker.power}-${idx}`}
                                        className="flex items-center justify-between text-sm"
                                    >
                                        <div className="flex items-center gap-2 min-w-0">
                                            {attacker.art && (
                                                <img
                                                    src={attacker.art}
                                                    alt=""
                                                    className="w-8 h-8 rounded object-cover border border-slate-600 shrink-0"
                                                />
                                            )}
                                            <span className="text-sm font-medium text-gray-200 truncate">
                                                {formatBigNumber(attacker.count)} × {attacker.power}
                                            </span>
                                        </div>
                                        <span className="text-red-400 font-bold shrink-0 pl-2">
                                            {formatBigNumber(attacker.totalPower)}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};

export default CombatSummaryPanel;

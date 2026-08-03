import { useState, useCallback } from 'react';
import { createBattlefieldCard } from '../utils/cardUtils';

/** Drop a set of card ids from an assignment map without mutating it. */
const omitIds = (map, ids) => {
    const next = { ...map };
    ids.forEach(id => delete next[id]);
    return next;
};

/**
 * Custom hook for managing targeting mode and multi-select/stack selection.
 *
 * Declare Attackers is opponent-aware: `attackTargets` maps a selected card id
 * to the opponent it is aimed at, while `selectedIds` stays the flat union of
 * everything selected. Keeping both means every existing consumer of
 * `selectedIds` (card glow, the count slider, Select All, the effective-total
 * readouts) works unchanged, and the assignment is purely additive.
 *
 * @param {Object} gameState - The game state object from useGameState
 * @param {Object} opponents - The opponent state from useOpponents
 */
const useTargetingMode = (gameState, opponents = {}) => {
    const {
        cards,
        setCards,
        logAction,
        saveHistoryState,
        gameEngineRef,
        addToStack,
        setCurrentCombatStep,
        setAbilityStack,
        setCurrentPhase
    } = gameState;

    // Which opponent newly tapped creatures are aimed at.
    const { activeOpponentId = null, opponents: opponentList = [] } = opponents;

    // --- Targeting Mode State ---
    const [targetingMode, setTargetingMode] = useState({
        active: false,
        sourceId: null,
        action: null,
        mode: 'single', // 'single' | 'multiple'
        selectedIds: [],
        attackTargets: {}, // cardId -> opponentId, during declare-attackers
        data: null, // Generic data payload (e.g. ability definition)
        sliderStackKey: null // Key of the stack currently showing the attacker-count slider
    });

    // --- Actions ---

    const cancelTargeting = useCallback(() => {
        setTargetingMode({
            active: false, sourceId: null, action: null, mode: 'single',
            selectedIds: [], attackTargets: {}, data: null, sliderStackKey: null
        });
    }, []);

    const setSliderStackKey = useCallback((key) => {
        setTargetingMode(prev => ({ ...prev, sliderStackKey: key }));
    }, []);

    const startTargetingMode = useCallback((options) => {
        setTargetingMode({
            active: true,
            sourceId: options.sourceId || null,
            action: options.action,
            mode: options.mode || 'single',
            selectedIds: options.selectedIds || [],
            attackTargets: options.attackTargets || {},
            data: options.data || null,
            sliderStackKey: null
        });
    }, []);

    const handleZoneSelection = useCallback((zone) => {
        if (!targetingMode.active || targetingMode.action !== 'remove-to-zone') return;

        const sourceCard = cards.find(c => c.id === targetingMode.sourceId);
        if (!sourceCard) return;

        logAction(`${sourceCard.name} sent to ${zone}`);

        setCards(prev => prev.map(c => {
            if (c.id === sourceCard.id) {
                return { ...c, zone: zone, attachedTo: null };
            }
            if (c.attachedTo === sourceCard.id) {
                return { ...c, attachedTo: null, zone: 'battlefield' };
            }
            return c;
        }));

        cancelTargeting();
    }, [targetingMode, cards, logAction, setCards, cancelTargeting]);

    const handleTargetSelection = useCallback((targetCard) => {
        if (!targetingMode.active) return;
        if (targetingMode.sourceId === targetCard.id) return;

        const sourceCard = cards.find(c => c.id === targetingMode.sourceId);

        if (targetingMode.action === 'equip') {
            logAction(`Equipped ${sourceCard?.name} to ${targetCard.name}`);

            setCards(prev => prev.map(c => {
                if (c.id === sourceCard.id) {
                    return { ...c, attachedTo: targetCard.id, zone: 'attached' };
                }
                return c;
            }));
            cancelTargeting();
        } else if (targetingMode.action === 'enchant') {
            const auraDef = targetingMode.data;
            logAction(`Enchanted ${targetCard.name} with ${auraDef.name}`);

            const newAura = createBattlefieldCard(auraDef, {
                attachedTo: targetCard.id,
                zone: 'attached'
            }, { cards, gameEngineRef });

            setCards(prev => [...prev, newAura]);
            saveHistoryState([...cards, newAura]);

            // Process ETB for Aura?
            if (gameEngineRef.current) {
                const etbTriggers = gameEngineRef.current.processEntersBattlefield(newAura);
                etbTriggers.forEach(t => {
                    const description = t.ability.description || `When ${t.source.name} enters: ${t.ability.effect}`;
                    addToStack(t.source, description, t.ability.trigger || 'on_enter_battlefield', t);
                });
            }
            cancelTargeting();
        } else if (targetingMode.action === 'activate-ability') {
            const abilityDef = targetingMode.data;

            // Special handling for equip/attach effects
            // logic moved to App.jsx onConfirm
            setTargetingMode(prev => ({ ...prev, selectedIds: [targetCard.id] }));
        } else if (targetingMode.action === 'resolve-trigger') {
            // Just select the target. Resolution happens in App.jsx onConfirm.
            setTargetingMode(prev => ({ ...prev, selectedIds: [targetCard.id] }));
        }

    }, [targetingMode, cards, logAction, setCards, cancelTargeting, gameEngineRef, addToStack]);

    const handleMultiSelect = useCallback((card, visibleStacks) => {
        if (targetingMode.action === 'declare-attackers' || targetingMode.action === 'declare-blockers') {
            const isCreature = card.type === 'Creature' || (card.type_line && card.type_line.includes('Creature'));
            if (!isCreature) return;

            // For attackers, must be untapped. For blockers (selecting attackers), no tap check needed here, managed by eligibility
            if (targetingMode.action === 'declare-attackers' && card.tapped) return;

            // Single card click behavior (toggle the entire stack)
            const stack = visibleStacks?.find(s => s.cards.some(c => c.id === card.id));
            const stackIds = stack ? stack.cards.map(c => c.id) : [card.id];

            setTargetingMode(prev => {
                const selectedInStack = stackIds.filter(id => prev.selectedIds.includes(id));
                // setTargetingMode is called with plain literals elsewhere, so the
                // map can legitimately be absent.
                const prevAimed = prev.attackTargets || {};

                // Blockers keeps the plain all-or-nothing toggle: it marks which
                // attackers got blocked and carries no opponent assignment of its own.
                if (prev.action !== 'declare-attackers') {
                    const newIds = selectedInStack.length > 0
                        ? prev.selectedIds.filter(id => !stackIds.includes(id))
                        : [...prev.selectedIds, ...stackIds];
                    return { ...prev, selectedIds: newIds, sliderStackKey: null };
                }

                // Attackers: a stack already aimed at a *different* opponent is
                // re-aimed rather than deselected. "Send these at Opp 2 instead"
                // is the common correction, and deselect-then-reselect is two taps.
                const aimedElsewhere = selectedInStack.some(id => prevAimed[id] !== activeOpponentId);

                if (selectedInStack.length > 0 && !aimedElsewhere) {
                    return {
                        ...prev,
                        selectedIds: prev.selectedIds.filter(id => !stackIds.includes(id)),
                        attackTargets: omitIds(prevAimed, stackIds),
                        sliderStackKey: null
                    };
                }

                const aimed = { ...prevAimed };
                stackIds.forEach(id => { aimed[id] = activeOpponentId; });

                return {
                    ...prev,
                    selectedIds: [...prev.selectedIds.filter(id => !stackIds.includes(id)), ...stackIds],
                    attackTargets: aimed,
                    sliderStackKey: null
                };
            });
        }
    }, [targetingMode.action, activeOpponentId]);

    // Partial attacker selection from a stack's count slider. The slider is
    // operated with an opponent selected, so the chosen members are aimed there
    // and the dropped ones lose their aim.
    const updateStackSelection = useCallback((stackCards, count) => {
        const stackIds = stackCards.map(c => c.id);
        const newStackSelection = stackIds.slice(0, count);

        setTargetingMode(prev => {
            if (prev.action !== 'declare-attackers') return prev;

            const otherSelectedIds = prev.selectedIds.filter(id => !stackIds.includes(id));
            const aimed = omitIds(prev.attackTargets || {}, stackIds);
            newStackSelection.forEach(id => { aimed[id] = activeOpponentId; });

            return {
                ...prev,
                selectedIds: [...otherSelectedIds, ...newStackSelection],
                attackTargets: aimed
            };
        });
    }, [activeOpponentId]);

    const handleToggleSelectAll = useCallback(() => {
        if (targetingMode.action !== 'declare-attackers') return;

        // Find all eligible attackers (untapped creatures on battlefield)
        const eligibleAttackers = cards.filter(c =>
            c.zone === 'battlefield' &&
            !c.tapped &&
            (c.type === 'Creature' || (c.type_line && c.type_line.includes('Creature')))
        );
        const eligibleIds = eligibleAttackers.map(c => c.id);

        setTargetingMode(prev => {
            // Check if all eligible are already selected
            const allSelected = eligibleIds.length > 0 && eligibleIds.every(id => prev.selectedIds.includes(id));

            if (allSelected) {
                // Clear all attackers
                return { ...prev, selectedIds: [], attackTargets: {} };
            }

            // Select all eligible, keeping splits already made by hand: only the
            // creatures this press adds are aimed at the selected opponent.
            const prevAimed = prev.attackTargets || {};
            const aimed = {};
            eligibleIds.forEach(id => {
                aimed[id] = prev.selectedIds.includes(id)
                    ? (prevAimed[id] ?? activeOpponentId)
                    : activeOpponentId;
            });

            return { ...prev, selectedIds: eligibleIds, attackTargets: aimed };
        });
    }, [targetingMode.action, cards, activeOpponentId]);

    const handleConfirmAttackers = useCallback(() => {
        const attackers = cards.filter(c => targetingMode.selectedIds.includes(c.id));
        const attackerIds = attackers.map(c => c.id);
        const attackTargets = targetingMode.attackTargets || {};

        // Save state before modifying
        saveHistoryState(cards);

        setCards(prev => prev.map(c => {
            if (attackerIds.includes(c.id)) {
                // Check for Vigilance
                const isVigilance = c.type_line?.toLowerCase().includes('vigilance') ||
                    c.oracle_text?.toLowerCase().includes('vigilance') ||
                    (c.abilities && c.abilities.some(a => a.keyword === 'vigilance'));

                return {
                    ...c,
                    tapped: !isVigilance,
                    attacking: true,
                    // Anything selected before an opponent was picked goes at the
                    // selected one, so no attacker is ever left unaimed.
                    attackingTarget: attackTargets[c.id] ?? activeOpponentId ?? null
                };
            }
            return c;
        }));

        let hasTriggers = false;

        // Process attack triggers
        try {
            if (gameEngineRef.current) {
                console.log(`[Confirm] Processing attack triggers for:`, attackerIds);
                const triggers = gameEngineRef.current.processAttackDeclaration(attackerIds);
                console.log(`[Confirm] Triggers found:`, triggers.length);

                if (triggers.length > 0) hasTriggers = true;

                // Reverse triggers before adding to stack so they resolve in the order they were found (LIFO)
                [...triggers].reverse().forEach(t => {
                    const description = t.ability.description ||
                        `Whenever ${t.source.name} attacks: ${t.ability.effect}`;
                    addToStack(t.source, description, 'on_attack', t);
                });
            }
        } catch (error) {
            console.error("[Confirm] Error processing attack triggers:", error);
            logAction("Error processing attack triggers check console");
        }

        // Log the split, not just the count — in a pod that is the useful part.
        const perOpponent = new Map();
        attackers.forEach(c => {
            const id = attackTargets[c.id] ?? activeOpponentId;
            perOpponent.set(id, (perOpponent.get(id) || 0) + 1);
        });
        const breakdown = opponentList
            .filter(o => perOpponent.has(o.id))
            .map(o => `${o.name} ×${perOpponent.get(o.id)}`)
            .join(', ');

        logAction(`Declared ${attackers.length} attackers${breakdown ? ` — ${breakdown}` : ''}`);
        cancelTargeting();
        return hasTriggers;
    }, [
        cards, targetingMode, saveHistoryState, setCards, gameEngineRef, addToStack,
        logAction, cancelTargeting, setCurrentPhase, setCurrentCombatStep,
        activeOpponentId, opponentList
    ]);

    return {
        // State
        targetingMode,
        setTargetingMode,

        // Actions
        startTargetingMode,
        cancelTargeting,
        handleZoneSelection,
        handleTargetSelection,
        handleMultiSelect,
        handleToggleSelectAll,
        updateStackSelection,
        setSliderStackKey,
        handleConfirmAttackers
    };
};

export default useTargetingMode;

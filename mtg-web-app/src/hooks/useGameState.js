import { useState, useEffect, useRef, useCallback, useLayoutEffect, useMemo } from 'react';
import { calculateCardStats, calculateEffectiveTotal, getCardZone, isMinimalDisplayLand } from '../utils/cardUtils';
import { playTokenFlight } from '../utils/animations';
import GameEngine from '../utils/gameEngine';

// --- Constants ---

const TURN_STRUCTURE = {
    'Beginning': ['Untap', 'Upkeep', 'Draw'],
    'Main': ['Pre-Combat Main'],
    'Combat': ['Beginning of Combat', 'Declare Attackers', 'Declare Blockers', 'Combat Damage', 'End of Combat'],
    'Main 2': ['Post-Combat Main'], // Maps to 'Main 2' phase for UI compatibility
    'End': ['End', 'Cleanup']
};

// Flattened sequence for easy traversal
const FULL_TURN_SEQUENCE = [
    { phase: 'Beginning', step: 'Untap' },
    { phase: 'Beginning', step: 'Upkeep' },
    { phase: 'Beginning', step: 'Draw' },
    { phase: 'Main', step: 'Pre-Combat Main' },
    { phase: 'Combat', step: 'Beginning of Combat' },
    { phase: 'Combat', step: 'Declare Attackers' },
    { phase: 'Combat', step: 'Declare Blockers' },
    { phase: 'Combat', step: 'Combat Damage' },
    { phase: 'Combat', step: 'End of Combat' },
    { phase: 'Main 2', step: 'Post-Combat Main' },
    { phase: 'End', step: 'End' },
    { phase: 'End', step: 'Cleanup' }
];

// For UI compatibility, expose standard phases
const PHASE_ORDER = ['Beginning', 'Main', 'Combat', 'Main 2', 'End'];
const COMBAT_STEPS = TURN_STRUCTURE['Combat'];

/**
 * Custom hook for managing core game state including cards, phases, history, and ability stack.
 */
const useGameState = () => {
    // --- Core State ---
    const [cards, setCards] = useState([]);
    const [history, setHistory] = useState([]);
    const [future, setFuture] = useState([]);
    const [actionLog, setActionLog] = useState([]);

    // --- Phase State ---
    const [currentPhase, setCurrentPhase] = useState(null);
    const [currentCombatStep, setCurrentCombatStep] = useState(null);
    const [turnNumber, setTurnNumber] = useState(1);

    // --- Battlefield View State ---
    // Which zone tab is visible: 'creatures' | 'others'. Only the active zone renders.
    const [activeZone, setActiveZone] = useState('creatures');

    // Live counts per zone tab. Includes virtual token stacks (Scute Swarm ×10
    // counts as 10), so these are BigInt — display via formatBigNumber only.
    const zoneCounts = useMemo(() => {
        const visible = cards.filter(c => c.zone === 'battlefield' && !c.attachedTo && !isMinimalDisplayLand(c));
        return {
            creatures: calculateEffectiveTotal(visible.filter(c => getCardZone(c) === 'creatures')),
            others: calculateEffectiveTotal(visible.filter(c => getCardZone(c) === 'others'))
        };
    }, [cards]);

    // --- Ability Stack State ---
    const [abilityStack, setAbilityStack] = useState([]);
    const [isStackCollapsed, setIsStackCollapsed] = useState(false);
    const resolvingAbilities = useRef(new Set()); // Track abilities currently being resolved

    // --- Animation Queue State ---
    const [pendingAnimations, setPendingAnimations] = useState([]);

    // --- Engine Reference ---
    const gameEngineRef = useRef(null);

    // Initialize Engine
    useEffect(() => {
        gameEngineRef.current = new GameEngine(cards);
    }, []);

    // Process Pending Animations (Deferred to allow layout updates)
    useLayoutEffect(() => {
        if (pendingAnimations.length > 0) {
            // Trigger animations in the next frame to ensure the DOM is fully stable
            requestAnimationFrame(() => {
                pendingAnimations.forEach(anim => {
                    const targetEl = document.getElementById(`card-${anim.targetId}`);
                    if (targetEl) {
                        const targetRect = targetEl.getBoundingClientRect();
                        playTokenFlight(anim.sourceRect, targetRect, anim.card, anim.duration);
                    }
                });
            });
            // Clear queue immediately
            setPendingAnimations([]);
        }
    }, [pendingAnimations]);

    useEffect(() => {
        if (gameEngineRef.current) {
            gameEngineRef.current.updateBattlefield(cards);
        }

        // --- Spawn State Decay ---
        // Automatically clear spawnSourcePos after 3s to prevent repeat flights on remount
        const hasSpawning = cards.some(c => c.spawnSourcePos);
        if (hasSpawning) {
            const timer = setTimeout(() => {
                setCards(prev => prev.map(c => {
                    if (c.spawnSourcePos) {
                        const { spawnSourcePos, spawnDelay, ...rest } = c;
                        return rest;
                    }
                    return c;
                }));
            }, 3000);
            return () => clearTimeout(timer);
        }
    }, [cards]);

    // --- Actions ---

    const logAction = useCallback((desc) => {
        setActionLog(prev => [{ id: Date.now(), time: new Date().toLocaleTimeString(), desc }, ...prev]);
    }, []);

    const saveHistoryState = useCallback((newCards) => {
        // Use structuredClone to support BigInt serialization
        setHistory(prev => [...prev, structuredClone(cards)]);
        setCards(newCards);
        setFuture([]); // Clear redo stack on new action
    }, [cards]);

    const undo = useCallback(() => {
        if (history.length > 0) {
            const prev = history[history.length - 1];
            // Use structuredClone to duplicate state for future stack
            setFuture(prevFuture => [structuredClone(cards), ...prevFuture]);
            setCards(prev);
            setHistory(prevHist => prevHist.slice(0, -1));
        }
    }, [history, cards]);

    const redo = useCallback(() => {
        if (future.length > 0) {
            const next = future[0];
            // Use structuredClone to duplicate state for history stack
            setHistory(prevHist => [...prevHist, structuredClone(cards)]);
            setCards(next);
            setFuture(prevFuture => prevFuture.slice(1));
        }
    }, [future, cards]);


    // --- Phase Management ---

    // Helper: Untap all cards
    const untapAll = useCallback(() => {
        setCards(prev => prev.map(c => ({ ...c, tapped: false })));
        logAction('Untapped all permanents');
    }, [logAction]);

    const handlePhaseChange = useCallback((phase, cardPositions = {}) => {
        // Special Handling: Untap Step
        // If we are entering 'Beginning', we impliedly start at Untap -> Upkeep -> Draw
        // But the UI currently calls this with just the Phase name.

        // Logic Refinement:
        // 1. If phase is 'Beginning', we trigger untap.
        // 2. We set currentPhase to 'Beginning' and maybe track step internally if we wanted full granularity exposed.
        // For now, we keep the UI phase-based but execute step logic.

        // CLEAR ANIMATION TAGS: On phase change, ensure no old cards re-fly
        setCards(prev => prev.map(c => {
            if (c.isNewToken || c.spawnSourcePos || c.spawnDelay) {
                const { isNewToken, spawnSourcePos, spawnDelay, flightDuration, ...rest } = c;
                return rest;
            }
            return c;
        }));

        setCurrentPhase(phase);
        logAction(`Phase: ${phase}`);

        if (phase === 'Beginning') {
            untapAll();
            setCards(prev => prev.map(c => ({ ...c, enteredThisTurn: false })));
        }

        // Initialize combat step when entering combat phase
        if (phase === 'Combat') {
            setCurrentCombatStep(COMBAT_STEPS[0]);
            logAction(`Combat Step: ${COMBAT_STEPS[0]}`);
        } else {
            setCurrentCombatStep(null);
        }

        // Return triggers for UI to add to stack (caller can use cardPositions for sorting)
        if (gameEngineRef.current) {
            const triggers = gameEngineRef.current.processPhaseChange(phase.toLowerCase(), true);
            return triggers;
        }
        return [];
    }, [logAction, untapAll]);

    // Ref to track latest combat step for callbacks avoids stale closures
    const currentCombatStepRef = useRef(currentCombatStep);
    useEffect(() => {
        currentCombatStepRef.current = currentCombatStep;
    }, [currentCombatStep]);

    const advanceCombatStep = useCallback(() => {
        const currentStep = currentCombatStepRef.current;
        const currentIdx = COMBAT_STEPS.indexOf(currentStep);
        console.log(`[DEBUG] advanceCombatStep (REF): current=${currentStep}, idx=${currentIdx}`);

        if (currentIdx !== -1 && currentIdx < COMBAT_STEPS.length - 1) {
            const nextStep = COMBAT_STEPS[currentIdx + 1];
            console.log(`[DEBUG] transitioning to ${nextStep}`);
            setCurrentCombatStep(nextStep);
            logAction(`Combat Step: ${nextStep}`);
            return { nextStep, shouldDeclareAttackers: nextStep === 'Declare Attackers' };
        } else {
            console.log(`[DEBUG] advancing phase`);
            // All combat steps complete, signal to advance phase
            return { shouldAdvancePhase: true };
        }
    }, [logAction]);

    const advancePhase = useCallback(() => {
        if (!currentPhase) {
            return 'Beginning';
        } else {
            const idx = PHASE_ORDER.indexOf(currentPhase);
            if (idx !== -1 && idx < PHASE_ORDER.length - 1) {
                return PHASE_ORDER[idx + 1];
            }
        }
        return null;
    }, [currentPhase]);

    const endTurn = useCallback(() => {
        logAction("Turn Ended");
        setTurnNumber(prev => prev + 1);

        // Resolve delayed end-step effects (e.g. Orthion's token sacrifices).
        // Deliberately NOT processPhaseChange('end'): standard end-step triggers
        // already fired if the player stepped through the End phase.
        let endTriggers = [];
        if (gameEngineRef.current) {
            endTriggers = gameEngineRef.current.processEndOfTurn();
        }

        // Clear phase state
        setCurrentPhase(null);
        setCurrentCombatStep(null);

        // Clear attacking status, temporary buffs, and ANIMATION TAGS from all creatures
        setCards(prev => {
            let updatedCards = prev.map(c => {
                const { isNewToken, spawnSourcePos, spawnDelay, flightDuration, ...rest } = c;
                return {
                    ...rest,
                    attacking: false,
                    attackingTarget: null,
                    isBlocked: false,
                    tempPowerBonus: 0,
                    tempToughnessBonus: 0,
                    enteredThisTurn: false
                };
            });

            // Process sacrifice triggers if any
            endTriggers.forEach(trigger => {
                if (trigger.ability && trigger.ability.effect === 'sacrifice_cards') {
                    const idsToRemove = trigger.ability.targetIds || [];
                    updatedCards = updatedCards.filter(c => !idsToRemove.includes(c.id));
                    logAction(trigger.ability.description || 'Sacrificed tokens at end of turn');
                }
            });

            return updatedCards;
        });

        return endTriggers;
    }, [logAction, gameEngineRef]);

    // --- Ability Stack Management ---

    // --- Ability Stack Management ---

    const addToStack = useCallback((...args) => {
        const [sourceCard, description, triggerType, triggerObj] = args;

        // Support for new LIFO Stack detailed object format (single argument)
        if (args.length === 1 && sourceCard && typeof sourceCard === 'object' && !sourceCard.id && sourceCard.sourceName) {
            const stackItem = sourceCard;
            setAbilityStack(prev => [...prev, {
                ...stackItem,
                timestamp: Date.now(),
                id: stackItem.id || (Date.now() + Math.random())
            }]);
            logAction(`Triggered: ${stackItem.sourceName} - ${stackItem.description}`);
            return;
        }

        // Standard flow - add to stack for manual resolution
        let detectedType = triggerType;

        // Auto-detect type based on description if not provided
        if (!detectedType || detectedType === 'trigger') {
            if (description && description.toLowerCase().startsWith('at')) {
                detectedType = 'at';
            } else if (description && description.toLowerCase().startsWith('when')) {
                detectedType = 'when';
            }
        }

        const newAbility = {
            id: Date.now() + Math.random(),
            sourceName: sourceCard.name,
            sourceColors: sourceCard.colors || [],
            sourceId: sourceCard.id,
            description: description,
            triggerType: detectedType || 'when',
            trigger: triggerObj?.trigger, // Store the actual trigger type (e.g., 'deferred_token_creation')
            triggerObj: triggerObj,
            requiresTarget: triggerObj?.requiresTarget || triggerObj?.ability?.requiresTarget || false,
            ability: triggerObj?.ability,
            target: triggerObj?.ability?.target,
            // Only use tokenTemplate art for deferred_token_creation, not for the parent trigger
            sourceArt: (triggerObj?.trigger === 'deferred_token_creation' && triggerObj.tokenTemplate && (triggerObj.tokenTemplate.art_crop || triggerObj.tokenTemplate.image_uris?.art_crop || triggerObj.tokenTemplate.image_uris?.normal))
                || sourceCard.sourceArt || sourceCard.art_crop || sourceCard.image_normal,
            sourceType: sourceCard.type_line,
            timestamp: Date.now()
        };
        setAbilityStack(prev => [...prev, newAbility]);
        logAction(`Triggered: ${sourceCard.name} - ${description}`);
    }, [logAction]);

    const resolveStackAbility = useCallback((ability, recentCards = [], startTargetingCallback, manualTargets = null, spawnPos = null) => {
        // Guard: Prevent resolving the same ability multiple times
        if (resolvingAbilities.current.has(ability.id)) {
            console.log('⚠️ Already resolving:', ability.id, '- skipping duplicate call');
            return { needsTargeting: false };
        }

        // Mark this ability as being resolved
        resolvingAbilities.current.add(ability.id);
        console.log('🔍 Starting resolution for:', ability.id, ability.sourceName);

        // Auto-detect spawn position from stack item if not provided
        let effectiveSpawnPos = spawnPos;
        if (!effectiveSpawnPos) {
            const stackEl = document.getElementById(`stack-item-${ability.id}`);
            if (stackEl) {
                const rect = stackEl.getBoundingClientRect();
                effectiveSpawnPos = { x: rect.left, y: rect.top };
            }
        }

        // Check if this ability needs targeting BEFORE resolution
        // Skip check if manualTargets are provided (implies targeting done or not needed)
        if (!manualTargets) {
            // 1. New Explicit Logic
            if (ability.requiresTarget || ability.ability?.effect === 'equip' || ability.triggerObj?.ability?.effect === 'equip') {
                // Check if valid targets exist
                const source = recentCards.find(c => c.id === ability.sourceId) || { id: ability.sourceId };
                const targetSpec = ability.target || ability.ability?.target || ability.triggerObj?.ability?.target || 'creature';
                const validTargets = gameEngineRef.current ? gameEngineRef.current.findTargets(targetSpec, recentCards, source) : [];

                if (validTargets.length === 0) {
                    logAction(`Ability fizzled: No valid targets for ${ability.sourceName}`);
                    resolvingAbilities.current.delete(ability.id);
                    setAbilityStack(prev => prev.filter(a => a.id !== ability.id));
                    return { needsTargeting: false };
                }

                if (startTargetingCallback) {
                    resolvingAbilities.current.delete(ability.id); // Remove from resolving set
                    return { needsTargeting: true, ability: ability };
                }
            }

            // 2. Legacy Logic (Implicit from triggerObj)
            if (ability.triggerObj && ability.triggerObj.ability) {
                const abilityDef = ability.triggerObj.ability;
                const needsTargeting = abilityDef.target &&
                    typeof abilityDef.target === 'string' &&
                    (abilityDef.target.includes('another') || abilityDef.target.includes('target')) &&
                    !abilityDef.targetIds;

                if (needsTargeting) {
                    // Check if valid targets exist
                    const source = recentCards.find(c => c.id === ability.sourceId) || { id: ability.sourceId };
                    const validTargets = gameEngineRef.current ? gameEngineRef.current.findTargets(abilityDef.target, recentCards, source) : [];

                    if (validTargets.length === 0) {
                        logAction(`Ability fizzled: No valid targets for ${ability.sourceName}`);
                        resolvingAbilities.current.delete(ability.id);
                        setAbilityStack(prev => prev.filter(a => a.id !== ability.id));
                        return { needsTargeting: false };
                    }

                    if (startTargetingCallback) {
                        // Instead of resolving, initiate targeting mode
                        resolvingAbilities.current.delete(ability.id); // Remove from resolving set
                        return { needsTargeting: true, ability: ability };
                    }
                }
            }
        }

        // Handle Resolution

        // 1. Callback based resolution (New)
        if (ability.onResolve) {
            ability.onResolve(manualTargets); // For no-target, creates effects directly
            // Cleanup: Remove from resolving set
            resolvingAbilities.current.delete(ability.id);
            setAbilityStack(prev => prev.filter(a => a.id !== ability.id));
            logAction(`Resolved: ${ability.sourceName}`);
            return { needsTargeting: false };
        }

        // 2. Legacy GameEngine resolution
        if (ability.triggerObj && ability.triggerObj.execute) {
            console.log('Resolving with targets:', manualTargets);
            try {
                // Regular trigger resolution
                const result = ability.triggerObj.execute(cards, recentCards, manualTargets);

                // Handle new return format { newCards, triggers }
                const resultNewCards = result.newCards || result;
                const triggers = result.triggers || [];

                // MERGE LOGIC: Handle updates to existing cards (by ID) vs new cards
                let updatedCards = (() => {
                    const newIds = new Set(resultNewCards.map(c => c.id));
                    const kept = cards.filter(c => !newIds.has(c.id));
                    return [...kept, ...resultNewCards];
                })();

                logAction(ability.triggerObj.log?.description || `Resolved: ${ability.sourceName} - ${ability.description}`);

                // Update stack state: remove the resolved ability AND add new triggers
                const triggersToAdd = [];
                let finalCards = updatedCards;

                triggers.forEach(t => {
                    // Check if this is an auto-resolvable token trigger
                    const effect = t.ability?.effect;
                    const isTokenCreation = [
                        'create_token',
                        'create_token_copy',
                        'create_deferred_token_copy',
                        'create_named_token',
                        'create_related_token',
                        'create_mobilize_warriors',
                        'orthion_copy_single',
                        'orthion_copy_five'
                    ].includes(effect);

                    const isTokenETB = t.ability?.trigger === 'on_token_enter_battlefield';
                    const isDeferredToken = t.trigger === 'deferred_token_creation';

                    const abilityDef = t.ability;
                    const requiresTarget = abilityDef && (
                        (abilityDef.requiresTarget) ||
                        (abilityDef.target &&
                            typeof abilityDef.target === 'string' &&
                            (abilityDef.target.includes('target') || abilityDef.target.includes('another')) &&
                            !abilityDef.targetIds)
                    );

                    const isAutoResolvable = ((isTokenCreation || isDeferredToken || isTokenETB) && !requiresTarget);

                    if (isAutoResolvable && t.execute) {
                        try {
                            const autoResult = t.execute(finalCards);
                            const autoNewCards = autoResult.newCards || finalCards;

                            finalCards = autoNewCards;
                            const desc = t.description || t.ability?.description || `${t.source.name}: Token effect`;
                            logAction(`Auto-resolved: ${desc}`);

                            // Recursively check for more auto-resolvable triggers
                            if (autoResult.triggers && autoResult.triggers.length > 0) {
                                autoResult.triggers.forEach(nestedT => {
                                    const nestedIsTokenETB = nestedT.ability?.trigger === 'on_token_enter_battlefield';
                                    const nestedAbility = nestedT.ability;
                                    const nestedRequiresTarget = nestedAbility && (
                                        (nestedAbility.requiresTarget) ||
                                        (nestedAbility.target &&
                                            typeof nestedAbility.target === 'string' &&
                                            (nestedAbility.target.includes('target') || nestedAbility.target.includes('another')) &&
                                            !nestedAbility.targetIds)
                                    );

                                    if (nestedIsTokenETB && !nestedRequiresTarget && nestedT.execute) {
                                        try {
                                            const nestedResult = nestedT.execute(finalCards);
                                            finalCards = nestedResult.newCards || finalCards;
                                            const nestedDesc = nestedT.ability?.description || `${nestedT.source.name}: Token entered`;
                                            logAction(`Auto-resolved: ${nestedDesc}`);
                                        } catch (e) {
                                            console.warn("Failed nested auto-resolve:", e);
                                            triggersToAdd.push(nestedT);
                                        }
                                    } else {
                                        triggersToAdd.push(nestedT);
                                    }
                                });
                            }
                            return; // Skip adding this trigger to stack
                        } catch (e) {
                            console.warn("Failed to auto-resolve trigger:", e);
                            triggersToAdd.push(t);
                        }
                    } else {
                        triggersToAdd.push(t);
                    }
                });

                // TAG ALL NEW CARDS (Main + Auto-resolves) with spawn position for animation
                if (effectiveSpawnPos) {
                    const baseIds = new Set(cards.map(c => c.id));
                    const newCards = finalCards.filter(c => !baseIds.has(c.id));
                    const newCardsCount = newCards.length;

                    // Detect Equipment being attached to something new
                    const attachedEquipment = finalCards.filter(c => {
                        const oldCard = cards.find(oc => oc.id === c.id);
                        return c.attachedTo && oldCard && oldCard.attachedTo !== c.attachedTo;
                    });

                    // DYNAMIC ANIMATION CONFIG:
                    const VISUAL_CAP = 50;
                    const TIME_CAP = (newCardsCount + attachedEquipment.length) > 20 ? 1500 : 2500;

                    const visualStep = Math.max(1, Math.floor(newCardsCount / VISUAL_CAP));
                    const staggerDelay = Math.min(newCardsCount > 8 ? 40 : 100, TIME_CAP / Math.max(1, newCardsCount + attachedEquipment.length));

                    // Tiered flight duration based on quantity
                    let dynamicDuration = 700;
                    if (newCardsCount >= 8) dynamicDuration = 250;
                    else if (newCardsCount >= 4) dynamicDuration = 500;
                    else dynamicDuration = 700;

                    let staggerIndex = 0;
                    finalCards = finalCards.map(c => {
                        const isExisting = baseIds.has(c.id);
                        const isEquipping = attachedEquipment.some(ae => ae.id === c.id);

                        // CLEANUP: Strip animation tags from EXISTING cards (unless they are currently equipping)
                        if (isExisting && !isEquipping && (c.spawnSourcePos || c.spawnDelay)) {
                            const { spawnSourcePos, spawnDelay, isNewToken, flightDuration, ...rest } = c;
                            return rest;
                        }

                        if (!isExisting || isEquipping) {
                            const currentIndex = staggerIndex++;
                            const isWithinVisualCap = (currentIndex % visualStep === 0) && (currentIndex / visualStep < VISUAL_CAP);

                            // Queue manual flight animation for existing equipment
                            if (isEquipping && isWithinVisualCap) {
                                setPendingAnimations(prev => [...prev, {
                                    sourceRect: {
                                        left: effectiveSpawnPos.x,
                                        top: effectiveSpawnPos.y,
                                        width: 140,
                                        height: 100
                                    },
                                    card: c,
                                    duration: dynamicDuration,
                                    targetId: c.attachedTo
                                }]);
                            }

                            return {
                                ...c,
                                spawnSourcePos: isWithinVisualCap ? effectiveSpawnPos : null,
                                spawnDelay: currentIndex * staggerDelay,
                                flightDuration: dynamicDuration,
                                isNewToken: !isExisting
                            };
                        }
                        return c;
                    });

                    if (newCardsCount > VISUAL_CAP) {
                        // console.log(`[MegaSwarm] Distributed ${VISUAL_CAP} flights across ${newCardsCount} cards. Stagger: ${staggerDelay.toFixed(1)}ms`);
                    }
                }

                // Update cards with the final state
                setCards(finalCards);

                setAbilityStack(prev => {
                    const filtered = prev.filter(a => a.id !== ability.id);
                    const newAbilities = triggersToAdd.map((t, index) => {
                        const isDeferred = t.trigger === 'deferred_token_creation';
                        const desc = isDeferred ? t.description : (t.ability?.description || `${t.source.name} triggered`);
                        const type = isDeferred ? t.trigger : 'trigger';

                        let displayName = t.source.name;
                        let displayColors = t.source.colors || [];
                        let displayArt = t.source.art_crop || t.source.image_uris?.art_crop || t.source.image_uris?.normal;

                        if (isDeferred && t.tokenTemplate) {
                            displayName = `Creating: ${t.tokenTemplate.name}`;
                            displayColors = t.tokenTemplate.colors || [];
                            displayArt = t.tokenTemplate.art_crop || t.tokenTemplate.image_uris?.art_crop || t.tokenTemplate.image_uris?.normal || displayArt;
                        }

                        return {
                            id: `${Date.now()}-${Math.random()}-${performance.now()}-${index}`,
                            sourceName: displayName,
                            sourceColors: displayColors,
                            sourceArt: displayArt,
                            sourceId: t.source?.id,
                            description: desc,
                            triggerType: type,
                            trigger: t.trigger,
                            triggerObj: t,
                            timestamp: Date.now()
                        };
                    });

                    return [...filtered, ...newAbilities];
                });

                saveHistoryState(finalCards);
            } catch (err) {
                console.error("Failed to execute ability:", err);
                logAction(`Error resolving ${ability.sourceName}: ${err.message}`);
                setAbilityStack(prev => prev.filter(a => a.id !== ability.id));
            }
        } else {
            logAction(`Resolved: ${ability.sourceName} - ${ability.description}`);
            setAbilityStack(prev => prev.filter(a => a.id !== ability.id));
        }

        // Cleanup: Remove from resolving set
        resolvingAbilities.current.delete(ability.id);
        console.log('✅ Finished resolving:', ability.id);

        return { needsTargeting: false };
    }, [cards, logAction, saveHistoryState, addToStack]);

    const removeFromStack = useCallback((ability) => {
        logAction(`Removed from stack: ${ability.sourceName}`);
        setAbilityStack(prev => prev.filter(a => a.id !== ability.id));
    }, [logAction]);

    const resolveAllStack = useCallback((recentCards = []) => {
        let currentCards = [...cards];
        const newTriggers = [];

        // Resolve all items currently on the stack. 
        // We iterate in reverse to simulate LIFO resolution (top of stack first)
        const stackToResolve = [...abilityStack].reverse();

        stackToResolve.forEach(ability => {
            // Skip if no execute function (just a text item)
            if (ability.triggerObj && ability.triggerObj.execute) {
                const result = ability.triggerObj.execute(currentCards, recentCards);

                // Handle return formats
                const nextCards = result.newCards || result;
                const triggers = result.triggers || [];

                currentCards = nextCards;
                newTriggers.push(...triggers);

                logAction(ability.triggerObj.log?.description || `Resolved: ${ability.sourceName}`);
            } else {
                logAction(`Resolved: ${ability.sourceName} - ${ability.description}`);
            }
        });

        // Find stack position for animation
        const stackEl = document.getElementById('stack-container') || document.getElementById('stack-list');
        const stackRect = stackEl?.getBoundingClientRect();
        const spawnPos = stackRect ? { x: stackRect.left, y: stackRect.top } : null;

        if (spawnPos) {
            const baseIds = new Set(cards.map(c => c.id));
            const newCardsCount = currentCards.filter(c => !baseIds.has(c.id)).length;

            const VISUAL_CAP = 50;
            const TIME_CAP = newCardsCount > 20 ? 1500 : 2500;

            const visualStep = Math.max(1, Math.floor(newCardsCount / VISUAL_CAP));
            const staggerDelay = Math.min(newCardsCount > 8 ? 40 : 100, TIME_CAP / Math.max(1, newCardsCount));

            // Tiered flight duration
            let dynamicDuration = 700;
            if (newCardsCount >= 8) dynamicDuration = 250;     // Rapid fire
            else if (newCardsCount >= 4) dynamicDuration = 500; // Fast
            else dynamicDuration = 700;                         // Standard

            let staggerIndex = 0;
            currentCards = currentCards.map(c => {
                const isExisting = baseIds.has(c.id);

                // CLEANUP: Strip animation tags from EXISTING cards
                if (isExisting && (c.spawnSourcePos || c.spawnDelay)) {
                    const { spawnSourcePos, spawnDelay, isNewToken, flightDuration, ...rest } = c;
                    return rest;
                }

                if (!isExisting) {
                    const currentIndex = staggerIndex++;
                    const isWithinVisualCap = (currentIndex % visualStep === 0) && (currentIndex / visualStep < VISUAL_CAP);

                    return {
                        ...c,
                        spawnSourcePos: isWithinVisualCap ? spawnPos : null,
                        spawnDelay: currentIndex * staggerDelay,
                        flightDuration: dynamicDuration,
                        isNewToken: true
                    };
                }
                return c;
            });

            if (newCardsCount > VISUAL_CAP) {
                console.log(`[MegaSwarm] ResolveAll: Distributed ${VISUAL_CAP} flights across ${newCardsCount} cards. Stagger: ${staggerDelay.toFixed(1)}ms`);
            }
        }

        setCards(currentCards);

        if (stackToResolve.length > 0) {
            saveHistoryState(currentCards);
        }

        // Set stack to ONLY the new triggers (replacing the resolved ones)
        const newStackItems = newTriggers.map((t, index) => {
            const isDeferred = t.trigger === 'deferred_token_creation';
            const desc = isDeferred ? t.description : (t.ability?.description || `${t.source.name} triggered`);
            const type = isDeferred ? t.trigger : 'trigger';

            // Use token template info if available for better UI
            let displayName = t.source.name;
            let displayColors = t.source.colors || [];

            if (isDeferred && t.tokenTemplate) {
                displayName = `Creating: ${t.tokenTemplate.name}`;
                displayColors = t.tokenTemplate.colors || [];
            }

            return {
                id: `${Date.now()}-${Math.random()}-${performance.now()}-${index}`,
                sourceName: displayName,
                sourceColors: displayColors,
                sourceId: t.source.id,
                description: desc,
                triggerType: type,
                trigger: t.trigger,
                triggerObj: t,
                timestamp: Date.now()
            };
        });

        setAbilityStack(newStackItems);

    }, [cards, abilityStack, logAction, saveHistoryState]);

    const clearStack = useCallback(() => {
        logAction("Stack cleared");
        setAbilityStack([]);
    }, [logAction]);

    return {
        // State
        cards,
        setCards,
        history,
        actionLog,
        currentPhase,
        setCurrentPhase,
        currentCombatStep,
        setCurrentCombatStep,
        turnNumber,
        activeZone,
        setActiveZone,
        zoneCounts,
        abilityStack,
        setAbilityStack,
        isStackCollapsed,
        setIsStackCollapsed,
        gameEngineRef,

        // Actions
        logAction,
        saveHistoryState,
        undo,
        redo,
        future,
        handlePhaseChange,
        advanceCombatStep,
        advancePhase,
        endTurn,

        // Stack Management
        addToStack,
        resolveStackAbility,
        removeFromStack,
        resolveAllStack,
        clearStack,

        // Constants (for external use)
        PHASE_ORDER,
        COMBAT_STEPS
    };
};

export default useGameState;

<template>
    <div 
        :id="labelSlotsStructDivId"
        :key="refactorCount"
        :contenteditable="!isFrozen ? 'true' : 'false'"
        @keydown.left="onLRKeyDown($event)"
        @keydown.right="onLRKeyDown($event)"
        @keydown.up="slotUpDown($event)"
        @keydown.down="slotUpDown($event)"
        @beforeinput="beforeInput"
        @keydown="forwardKeyEvent($event)"
        @keyup="forwardKeyEvent($event)"
        @focus="onFocus"
        @blur="blurEditableSlot"
        @paste.prevent.stop="forwardPaste"
        @input="onInput"
        @compositionend="onCompositionEnd"
        :class="{'next-to-eachother': true, [scssVars.labelSlotStructClassName]:true, 'prepend-self-only': !isFrameFolded && prependText === 'self', 'prepend-self-comma': !isFrameFolded && prependText === 'self,'}"
    >
            <!-- Note: the default text is only showing for new slots (1 subslot), we also use unicode zero width space character for empty slots for UI -->
            <LabelSlot
                v-for="(slotItem, slotIndex) in subSlots"
                :key="frameId + '_'  + labelIndex + '_' + slotIndex + '_' + refactorCount"
                ref="labelSlots"
                :labelSlotsIndex="labelIndex"
                :slotId="slotItem.id"
                :slotType="slotItem.type"
                :isDisabled="isDisabled"
                :default-text="placeholderText == null ? '' : placeholderText[slotIndex]"
                :paramPromptPending="paramPromptPending[slotIndex] ?? false"
                :code="getSlotCode(slotItem)"
                :frameId="frameId"
                :isEditableSlot="isEditableSlot(slotItem.type)"
                :isFrozen="isFrozen"
                :isEmphasised="isSlotEmphasised(slotItem)"
                :operatorPrecedenceTier="slotItem.operatorPrecedenceTier"
                @requestSlotsRefactoring="checkSlotRefactoring"
            />
    </div>
    <teleport to="body">    
        <BPopover
            v-if="showRenameIdentifierPopup"
            :show="showRenameIdentifierPopup"
            :target="labelSlotsStructDivId"
            :key="refactorCount"
            manual
            placement="top-start"
            :body-class="scssVars.renameIdentifierPopoverClassName"
        >
            <span>{{ renameIdentifierPopupMsg }}</span>
            <br>
            <br>
            <BButton variant="primary" v-html="renameAllPopupButtonLabel" @click="renameIdentifiers"></BButton>
        </BPopover>
    </teleport>
</template>

<script lang="ts">
import { AllFrameTypesIdentifier, AllowedSlotContent, areSlotCoreInfosEqual, BaseSlot, CaretPosition, CollapsedState, CurrentFrame, FieldSlot, FlatSlotBase, FrameObject, getFrameDefType, isSlotBracketType, isSlotQuoteType, LabelSlotsContent, MediaDataAndDim, OptionalSlotType, PythonExecRunningState, SlotCoreInfos, SlotCursorInfos, SlotsStructure, SlotType } from "@/types/types";
import { computed, defineComponent, ref } from "vue";
import { useStore } from "@/store/store";
import { mapStores } from "pinia";
import LabelSlot from "@/components/LabelSlot.vue";
import { bumpCaretRequestSeq, CustomEventTypes, getEditableSelectionText, getFrameLabelSlotLiteralCodeAndFocus, getFrameLabelSlotsStructureUID, getFunctionCallDefaultText, getLabelSlotUID, getMatchingBracket, getSelectionCursorsComparisonValue, getUIQuote, isElementEditableLabelSlotInput, isLabelSlotEditable, isSlotShortcutsPaneSpaceDueToDelay, openBracketCharacters, parseCodeLiteral, parseLabelSlotUID, setDocumentSelection, STRING_DOUBLEQUOTE_PLACERHOLDER, STRING_SINGLEQUOTE_PLACERHOLDER, stringQuoteCharacters, UIDoubleQuotesCharacters, UISingleQuotesCharacters, getGraphemeLength, getFrameHeaderUID, getLastCaretPosInsideParent, getFlatCodeSlotsInLabelStruct, focusCaretContainerInput, closeRenameIdentifierPopups, getImportFrameNameBindings, waitForElementId } from "@/helpers/editor";
import { checkCodeErrors, evaluateSlotType, filterAllowedJointChildrenAfter, generateFlatSlotBases, getFlatNeighbourFieldSlotInfos, getFrameParentSlotsLength, getParentOrJointParent, getSlotDefFromInfos, getSlotIdFromParentIdAndIndexSplit, getSlotParentIdAndIndexSplit, retrieveSlotByPredicate, retrieveSlotFromSlotInfos, getParentId, getFrameSectionIdFromFrameId, areSlotStructuresIsomorphic, getAncestorFrameOfTypeId, findSlotsWithIndentifierName, isAncestorGatedFrameTypeAllowed, isInsideTestFunction } from "@/helpers/storeMethods";
import { cloneDeep } from "lodash";
import Parser from "@/parser/parser";
import { calculateParamPrompt, invalidateParamPromptCache, prefetchImportedLibraryData } from "@/autocompletion/acManager";
import scssVars from "@/assets/style/_export.module.scss";
import { isMacOSPlatform, splitByRegexMatches } from "@/helpers/common";
import { detectBrowser } from "@/helpers/browser";
import { handleVerticalCaretMove } from "@/helpers/spans";
import { preparePasteMediaData } from "@/helpers/media";
import { useAsyncComputed } from "@/helpers/vue3composables";
import { vueComponentsAPIHandler } from "@/helpers/vueComponentAPI";
import { eventBus, TestingSectionAvailable } from "@/helpers/appContext";
import { BPopover } from "bootstrap-vue-next";

interface KeywordFrameConversionDef {
    keyword: string; // the word the user types, e.g. "return", "class", "def", "from"
    targetType: string; // AllFrameTypesIdentifier value
    slots: 0 | 1 | 2;
    splitWord?: string; // for keyword-based 2-slot splits: "in" (for), "as" (with), "import" (from-import)
    splitAtBrackets?: boolean; // funcdef only: split at "(" ... ")" instead of a keyword
    isJoint?: boolean; // elif/else/except/finally: converting also relocates the frame out of its
    // parent's normal childrenIds and into a joint-frame chain -- see isJointKeywordFrameConversionValid()
    // and performKeywordFrameConversion()'s relocation step.
    endsWithColon?: boolean; // 0-slot types whose own (fixed) label ends with " :" (try/else/finally,
    // as opposed to break/continue, which don't open a body and so have no colon at all): typing the
    // keyword immediately followed by ":" (no space) also converts, since that colon *is* the rest of
    // the frame's own fixed label -- see checkSlotRefactoring's wordColonRegex handling.
    enterCaretTarget?: CaretPosition; // return/except only: completing the bare keyword via Enter (or,
    // for except, via ":" too -- see endsWithColon) jumps straight to this frame-level caret position,
    // leaving the new expression slot blank, rather than focusing that slot the way every other
    // keyword's Enter/colon completion does -- these two are the only ones where nothing more usually
    // follows on the same line (a bare "return"/"except" is itself common Python) -- see
    // performKeywordFrameConversion's use of this field.
}

// A specific place a new joint frame could be inserted: which root's jointFrameIds array (rootId),
// at what index, and which joint types are actually valid there right now -- see
// computeJointAttachmentAfter()/resolveJointAttachmentPoint().
interface JointAttachmentPoint {
    rootId: number;
    insertIndex: number;
    allowedJointChildren: string[];
}

// Converts a funccall frame into one of these frame types the moment its (top-level) content starts
// with the given keyword followed by whitespace -- see checkSlotRefactoring()'s use of this table via
// isKeywordFrameConversionValid()/performKeywordFrameConversion(). elif/else/except/finally (isJoint)
// additionally require being a valid *joint continuation* of a preceding block -- a check sharing its
// core "RULE FOR THE JOINTS" narrowing with generateAvailableFrameCommands (store.ts) via
// filterAllowedJointChildrenAfter, in isJointKeywordFrameConversionValid().
// A type that isn't allowed at the frame's current location still converts when it belongs to a
// different section (imports, function/class definitions, or main code statements): the converted
// frame is then moved to that section, as if it had been pasted -- see getSectionRelocationTarget().
const keywordFrameConversions: KeywordFrameConversionDef[] = [
    {keyword: "if", targetType: AllFrameTypesIdentifier.if, slots: 1},
    {keyword: "while", targetType: AllFrameTypesIdentifier.while, slots: 1},
    {keyword: "return", targetType: AllFrameTypesIdentifier.return, slots: 1, enterCaretTarget: CaretPosition.below},
    {keyword: "global", targetType: AllFrameTypesIdentifier.global, slots: 1},
    {keyword: "raise", targetType: AllFrameTypesIdentifier.raise, slots: 1},
    {keyword: "assert", targetType: AllFrameTypesIdentifier.assert, slots: 1},
    {keyword: "match", targetType: AllFrameTypesIdentifier.match, slots: 1},
    {keyword: "case", targetType: AllFrameTypesIdentifier.case, slots: 1},
    {keyword: "library", targetType: AllFrameTypesIdentifier.library, slots: 1},
    {keyword: "import", targetType: AllFrameTypesIdentifier.import, slots: 1},
    {keyword: "class", targetType: AllFrameTypesIdentifier.classdef, slots: 1},
    {keyword: "for", targetType: AllFrameTypesIdentifier.for, slots: 2, splitWord: "in"},
    {keyword: "with", targetType: AllFrameTypesIdentifier.with, slots: 2, splitWord: "as"},
    {keyword: "from", targetType: AllFrameTypesIdentifier.fromimport, slots: 2, splitWord: "import"},
    {keyword: "def", targetType: AllFrameTypesIdentifier.funcdef, slots: 2, splitAtBrackets: true},
    {keyword: "break", targetType: AllFrameTypesIdentifier.break, slots: 0},
    {keyword: "continue", targetType: AllFrameTypesIdentifier.continue, slots: 0},
    {keyword: "try", targetType: AllFrameTypesIdentifier.try, slots: 0, endsWithColon: true},
    {keyword: "elif", targetType: AllFrameTypesIdentifier.elif, slots: 1, isJoint: true},
    {keyword: "else", targetType: AllFrameTypesIdentifier.else, slots: 0, isJoint: true, endsWithColon: true},
    {keyword: "except", targetType: AllFrameTypesIdentifier.except, slots: 1, isJoint: true, endsWithColon: true, enterCaretTarget: CaretPosition.body},
    {keyword: "finally", targetType: AllFrameTypesIdentifier.finally, slots: 0, isJoint: true, endsWithColon: true},
];
// The statement types that belong in My code (or inside a function): where they aren't allowed at the top level of a
// section, they are moved to My code, or, from the top level of the Testing section, into a new test function.
const mainStatementTypes: string[] = [AllFrameTypesIdentifier.if, AllFrameTypesIdentifier.while, AllFrameTypesIdentifier.for, AllFrameTypesIdentifier.with,
    AllFrameTypesIdentifier.try, AllFrameTypesIdentifier.match, AllFrameTypesIdentifier.raise];
const wordSpaceRegex = new RegExp("^([a-zA-Z0-9]+)\\s");
// Same, but anchored at the end instead of requiring a trailing whitespace character -- used when
// the conversion is triggered by Enter rather than by an actual typed space (see
// checkSlotRefactoring's triggeredByEnter option): Enter never types a character, so a bare keyword
// with nothing after it yet (e.g. "if" then Enter) has no real trailing whitespace in uiLiteralCode
// to match against. Enter is itself the deliberate "I'm done typing this word" signal a space would
// otherwise provide, but only when the word really is all there is -- the end anchor requires that,
// so a fully-typed call like "foo()" or "foo(3)" (which also starts with an alnum run) is never
// mistaken for a bare keyword just because Enter was pressed straight after it.
const wordOnlyAtStartRegex = new RegExp("^([a-zA-Z0-9]+)$");
// Matches a bare keyword immediately followed by ":" (no space in between) -- e.g. typing "else:"
// directly, the way a real colon-terminated Python header would naturally be typed. Only ever
// consulted for keywordFrameConversions entries with endsWithColon set: for the 0-slot types
// (try/else/finally) the colon the user just typed *is* the rest of the frame's own fixed label; for
// except (1-slot) it instead means "make it a bare except", the same blank-content shortcut as
// pressing Enter right after "except" -- see performKeywordFrameConversion's own except-specific
// caret handling for why both are treated the same way there.
const wordColonRegex = new RegExp("^([a-zA-Z0-9]+):");

export default defineComponent({
    name: "LabelSlotsStructure",
    
    setup(componentInstance){
        // Move the Options API style computed properties or methods here if we need them in setup:
        const subSlots = computed(() => useStore().getFlatSlotBases(componentInstance.frameId, componentInstance.labelIndex));
        const labelSlotsStructDivId = computed(() => getFrameLabelSlotsStructureUID(componentInstance.frameId, componentInstance.labelIndex));
        const isFocused = () => {
            // We check if we are the parent of the currently focused element, as it may be a contenteditable item within us:
            var selectedElement = window.getSelection()?.focusNode;
            while (selectedElement != null) {
                if (selectedElement instanceof Element && selectedElement.id === labelSlotsStructDivId.value) {
                    return true;
                }
                selectedElement = selectedElement.parentNode;
            }
            return false;
        };

        // Tracks, per subSlot index, whether that slot's placeholder (below) is still waiting on an
        // in-flight calculateParamPrompt() call -- surfaced to LabelSlot via paramPromptPending so it
        // can show a "still working on it" indicator instead of a misleadingly-blank slot. Written
        // directly (not derived through useAsyncComputed) since each param prompt promise resolves
        // independently of the others and of the overall placeholderText computation below.
        const paramPromptPending = ref<boolean[]>([]);

        // Migrating to Vue 3, we don't use the Vue 2 package vue-async-computed anymore.
        // Instead we can natively use a helper (see vue3composables.ts).
        const placeholderText = useAsyncComputed(async () => {
            // Look for the placeholder (default) text to put in slots.
            // Special rules apply for the "function name" part of a function call frame cf getFunctionCallDefaultText() in editor.ts.
            const isFuncCallFrame = useStore().frameObjects[componentInstance.frameId].frameType.type == AllFrameTypesIdentifier.funccall;
            if (subSlots.value.length == 1) {
                paramPromptPending.value = [false];
                // If we are on an optional label slots structure that doesn't contain anything yet, we only show the placeholder if we're focused
                const isOptionalEmpty = (useStore().frameObjects[componentInstance.frameId].frameType.labels[componentInstance.labelIndex].optionalSlot??OptionalSlotType.REQUIRED) == OptionalSlotType.HIDDEN_WHEN_UNFOCUSED_AND_BLANK && subSlots.value.length == 1 && subSlots.value[0].code.length == 0;
                if(isOptionalEmpty && !isFocused()){
                    return Promise.resolve([" "]);
                }
                return Promise.resolve([(isFuncCallFrame) ? getFunctionCallDefaultText(componentInstance.frameId) : componentInstance.defaultText]);
            }
            else {
                paramPromptPending.value = (subSlots.value as FlatSlotBase[]).map((slotItem) => slotItem.placeholderSource !== undefined);
                return Promise.all((subSlots.value as FlatSlotBase[]).map((slotItem, index) => slotItem.placeholderSource !== undefined
                    ? calculateParamPrompt(componentInstance.frameId, slotItem.placeholderSource, slotItem.focused ?? false).finally(() => {
                        paramPromptPending.value = paramPromptPending.value.map((p, i) => i === index ? false : p);
                    })
                    : Promise.resolve((useStore().frameObjects[componentInstance.frameId].frameType.type == AllFrameTypesIdentifier.funccall && index == 0)
                        ? getFunctionCallDefaultText(componentInstance.frameId)
                        : "\u200b")));
            }
        }, []);

        return { subSlots, labelSlotsStructDivId, isFocused, placeholderText, paramPromptPending };
    },

    components:{
        LabelSlot,
        BPopover,
    },

    props: {
        frameId: {type: Number, required: true},
        labelIndex: {type: Number, required: true},
        defaultText: String,
        isDisabled: Boolean,
        isFrozen: Boolean,
        prependSelfWhenInClass: Boolean,
    },

    data: function() {
        return {
            CustomEventTypes, // just to be able to use in template
            // Because the user edits the DOM directly, Vue can fail to realise it needs to update the DOM.
            // So we add a dummy counter variable that just increases every time we refactor (which includes all cases where
            // the user has edited things which might affect the slot structure) in order to nudge
            // Vue into re-rendering all items in our loop above.
            refactorCount : 0,
            prependText: "", // This is updated properly in updatePrependText()
            partialIgnoreRefocus: false, // see checkSlotRefactoring() for details
            labelSlotsStructFlatIdentifiersArrayBeforeFocusLoss: [] as string[], // the full label slots structure before that structure loses focus (set when it gets focus)
            renamableIdentifiersList: [] as {oldIdentifierName: string, newIdentifierName: string, changeSlotInfos: SlotCoreInfos[]}[],
            showRenameIdentifierPopup: false,
            renameIdentifierPopupMsg: "",
            // Bookkeeping for a funccall->keyword-frame or funccall->varassign conversion in flight
            // (see startPendingConversion()/finishPendingConversion()): whether one is currently
            // buffering keystrokes, what's been buffered so far, and the safety-net timeout that
            // releases the buffer if the target slot never appears.
            pendingConversionBufferActive: false,
            pendingConversionBuffer: "",
            pendingConversionBufferTimeoutId: undefined as ReturnType<typeof setTimeout> | undefined,
        };
    },

    created(){
        // Expose this component that other components might need.
        // Vue 3 has deprecated direct access to components.
        // (we don't set it in setup() because we want to have this accessible, and the component created!)
        const apiMethods = {
            checkSlotRefactoring: this.checkSlotRefactoring,
            updatePrependText: this.updatePrependText,
            updatePrependTextAndCheckErrors: this.updatePrependTextAndCheckErrors,
        };
        
        if(vueComponentsAPIHandler.labelSlotsStructureComponentAPI == null){    
            vueComponentsAPIHandler.labelSlotsStructureComponentAPI = {
                forInstance: {
                    [this.labelSlotsStructDivId]: apiMethods,
                },
            };
        }
        else{
            vueComponentsAPIHandler.labelSlotsStructureComponentAPI.forInstance[this.labelSlotsStructDivId] = apiMethods;
        }
    },

    mounted() {
        this.$nextTick(() => {
            this.updatePrependText();
        });
        eventBus.on(CustomEventTypes.updateParamPrompts, this.updateParamPromptsIfInList);
        eventBus.on(CustomEventTypes.renameIdentifier, this.renameIdentifiers);
        eventBus.on(CustomEventTypes.closeOtherRenameIdentifierPopup, this.closeRenameIdentifierPopupIfNotActive);
    },

    unmounted(){
        // In case this instance is unmounted mid-conversion (e.g. navigating away before the new
        // frame's slot appears), make sure we don't leak the keystroke listener or a stale pending
        // count -- there's no slot left worth flushing any buffered keystrokes into.
        this.finishPendingConversion(undefined);
        // Just to be safe with events, we clear off any registrations
        eventBus.off(CustomEventTypes.updateParamPrompts, this.updateParamPromptsIfInList);
        eventBus.off(CustomEventTypes.renameIdentifier, this.renameIdentifiers);
        eventBus.off(CustomEventTypes.closeOtherRenameIdentifierPopup, this.closeRenameIdentifierPopupIfNotActive);
    },

    computed:{
        ...mapStores(useStore),

        scssVars() {
            // just to be able to use in template
            return scssVars;
        },           
        
        // When the frame is folded (only showing its header, or header and documentation), we don't show the "self" of class methods
        isFrameFolded(): boolean {
            return (this.appStore.frameObjects[this.frameId]?.collapsedState ?? CollapsedState.FULLY_VISIBLE) != CollapsedState.FULLY_VISIBLE;
        },

        focusSlotCursorInfos(): SlotCursorInfos | undefined {
            return this.appStore.focusSlotCursorInfos;
        },

        emphasisedBracketsSlotId(): string | undefined {
            // The id of the bracketed structure whose brackets (both of them) are emphasised: the first one, in the
            // flat slots order, with a bracket right next to the text cursor (i.e. the cursor is just after the
            // opening bracket or just before the closing bracket, inside, or just before the opening bracket or
            // just after the closing bracket, outside). This is derived from the state only, and not stored in the
            // flat slots: subSlots gives new flat slot objects whenever the slots change (including their "focused"
            // flag, which isn't updated at the same time as the text cursor), so anything set on them gets lost.
            const focusSlotCursorInfos = this.focusSlotCursorInfos;
            if(!this.appStore.isEditing || !focusSlotCursorInfos || !this.appStore.anchorSlotCursorInfos
                || focusSlotCursorInfos.slotInfos.frameId != this.frameId || focusSlotCursorInfos.slotInfos.labelSlotsIndex != this.labelIndex){
                return undefined;
            }
            const focusSlotInfos = focusSlotCursorInfos.slotInfos;
            const focusSlotCursorPos = focusSlotCursorInfos.cursorPos;
            // The text cursor isn't always updated at the same time as the slots: for example, when deleting a bracket,
            // the slots change first, and the text cursor may then still point to a slot that doesn't exist anymore
            // (retrieving it from the store would then fail). So we look for the focused slot in the flat slots,
            // which always match the slots, and there is no emphasis until the text cursor is in an existing slot.
            const flatSlots = this.subSlots as FlatSlotBase[];
            const focusFlatSlot = flatSlots.find((slot) => areSlotCoreInfosEqual({frameId: this.frameId, labelSlotsIndex: this.labelIndex, slotId: slot.id, slotType: slot.type}, focusSlotInfos));
            if(!focusFlatSlot){
                return undefined;
            }
            const focusSlotCode = focusFlatSlot.code;
            const selectionCursorsComparisonValue = getSelectionCursorsComparisonValue()??0;
            const emphasisedBracket = flatSlots.find((slot) => {
                if(!isSlotBracketType(slot.type)){
                    return false;
                }
                const isOpeningBracket = (slot.type == SlotType.openingBracket);
                const parentIdSlotIndexSplit = getSlotParentIdAndIndexSplit(slot.id);
                const currentSlotCoreInfos: SlotCoreInfos = {frameId: this.frameId, labelSlotsIndex: this.labelIndex, slotId: slot.id, slotType: slot.type};
                const previousSlotId = isOpeningBracket 
                    ? getSlotIdFromParentIdAndIndexSplit(parentIdSlotIndexSplit.parentId, parentIdSlotIndexSplit.slotIndex - 1)
                    : slot.id + "," + ((retrieveSlotFromSlotInfos(currentSlotCoreInfos) as SlotsStructure).fields.length - 1);
                const nextSlotId = isOpeningBracket 
                    ? slot.id + "," + 0
                    : getSlotIdFromParentIdAndIndexSplit(parentIdSlotIndexSplit.parentId, parentIdSlotIndexSplit.slotIndex + 1);
                const focusCursorInPrevious = areSlotCoreInfosEqual({...currentSlotCoreInfos, slotId: previousSlotId, slotType: SlotType.code}, focusSlotInfos);
                const focusCursorInNext = areSlotCoreInfosEqual({...currentSlotCoreInfos, slotId: nextSlotId, slotType: SlotType.code}, focusSlotInfos);
                if(focusCursorInPrevious && selectionCursorsComparisonValue <= 0){
                    return focusSlotCode.substring(focusSlotCursorPos).trim().length == 0;
                }
                if(focusCursorInNext && selectionCursorsComparisonValue >= 0){
                    return focusSlotCursorPos == 0; // a slot cannot start with spaces
                }
                return false;
            });
            return emphasisedBracket?.id;
        },
        
        renameAllPopupButtonLabel(): string {
            return this.$t("buttonLabel.renameAllWithShortcut", {modifierkey: this.$t("contextMenu.ctrl")});
        },
    },

    watch: {
        // Whenever the rename identifier popup is closed (automatically, or by the user actions) we also clear the internal related flags
        showRenameIdentifierPopup(newVal){
            if(newVal == false){
                this.labelSlotsStructFlatIdentifiersArrayBeforeFocusLoss = [];
                this.renamableIdentifiersList = [];
                this.renameIdentifierPopupMsg = "";
            }
        },
    },

    methods:{
        isEditableSlot(slotType: SlotType): boolean {
            // We check the slot is editable by its characterics; if the user's code is being executed, we just flag it as uneditable.
            return ((this.appStore.pythonExecRunningState ?? PythonExecRunningState.NotRunning) == PythonExecRunningState.NotRunning) && isLabelSlotEditable(slotType);
        },

        getSlotCode(slot: FlatSlotBase): string {
            if(isSlotQuoteType(slot.type)){
                // We show quotes in the UI as textual opening or closing quotes
                return getUIQuote(slot.code, slot.type == SlotType.openingQuote);
            }
            // On Firefox there are problems typing into completely blank slots,
            // so we use a zero-width space if there is no code:
            return slot.code ? slot.code : "\u200B";
        },

        updateParamPromptsIfInList(frameIds: number[]) {
            if (frameIds.includes(this.frameId)) {
                // The refactor doesn't actually update the state (we're only updating param prompts)
                // so this param shouldn't matter but supply valid one just in case.  We scope the clone to
                // this frame: this runs for every frame after a load/paste, so a full clone of the whole
                // project each time is quadratic (several seconds for a few hundred frames):
                const stateBeforeChanges = this.appStore.cloneStateForUndo([this.frameId]);
                this.checkSlotRefactoring("", stateBeforeChanges, {useFlatMediaDataCode: true, skipCursorSetAndStateSave: true});
            }
        },
        
        onCompositionEnd(event: CompositionEvent) {
            // On Chrome and Safari, the final input event (with composing: false) doesn't seem to fire.
            // So we have to forward the earlier onCompositionEnd event instead.  We don't want to do this
            // on Firefox because otherwise we'll get a double input when it does fire input with composing:false.
            if (["chrome", "safari", "webkit"].includes(detectBrowser())) {
                const targetEl = (this.appStore.focusSlotCursorInfos ? document.getElementById(getLabelSlotUID(this.appStore.focusSlotCursorInfos.slotInfos)) : null)
                    ?? (this.appStore.anchorSlotCursorInfos ? document.getElementById(getLabelSlotUID(this.appStore.anchorSlotCursorInfos.slotInfos)) : null);
                if (targetEl != null) {
                    targetEl.dispatchEvent(new CompositionEvent(event.type, {
                        data: event.data,
                    }));
                }
            }
        },
        
        onInput(event: InputEvent) {
            // It is possible that the user has deleted the focus or anchor from the DOM, e.g. if they do a multi-slot
            // select then type.  But usually one of them should remain.  So we try focus first, and if that is gone, we try
            // anchor instead:
            const targetEl = (this.appStore.focusSlotCursorInfos ? document.getElementById(getLabelSlotUID(this.appStore.focusSlotCursorInfos.slotInfos)) : null)
                ?? (this.appStore.anchorSlotCursorInfos ? document.getElementById(getLabelSlotUID(this.appStore.anchorSlotCursorInfos.slotInfos)) : null);
            if (targetEl != null) {
                targetEl.dispatchEvent(new InputEvent(event.type, {
                    data: event.data,
                    isComposing: event.isComposing,
                }));
            }
            else {
                // So it seems that if you select from one empty slot to another
                // e.g. typing "+" in an empty slot then selecting around it, or
                //      selecting around a bracketed structure that has nothing directly adjacent
                // the browser behaviour in Firefox can be to delete all the involved spans
                // (despite the remaining zero-width space at the end of the last one)
                // and put the content in the parent div.  Which messes up our structure.
                // We know what this content is because it's the input string, and we know
                // the selection that was deleted because it's in mostRecentSelectedText,
                // but we must manually restore the selection if the input should have wrapped it,
                // because our usual mechanisms for detecting this will not work.
                // We call this a "bad delete".
                const closestDivId = this.appStore.focusSlotCursorInfos ? ("div_" + getLabelSlotUID(this.appStore.focusSlotCursorInfos.slotInfos)) : this.labelSlotsStructDivId;
                const closestDiv = document.getElementById(closestDivId);
                if (event.data) {
                    const openBracket = openBracketCharacters.includes(event.data);
                    if (openBracket || stringQuoteCharacters.includes(event.data)) {
                        // We make a fake element with the content we are restoring so that the rest of the code works properly:
                        const appendSel = document.createElement("div");
                        appendSel.classList.add(scssVars.labelSlotInputClassName);
                        const closing = openBracket ? getMatchingBracket(event.data, true) : event.data;
                        let sel = this.appStore.mostRecentSelectedText;
                        // This does have a slight disadvantage that any smart quotes the user meant to insert
                        // (e.g. inside a string literal) will get mangled, but I think we just live with that:
                        sel = sel.replace(new RegExp(`[${UIDoubleQuotesCharacters[0]}${UIDoubleQuotesCharacters[1]}]`, "g"), STRING_DOUBLEQUOTE_PLACERHOLDER);
                        sel = sel.replace(new RegExp(`[${UISingleQuotesCharacters[0]}${UISingleQuotesCharacters[1]}]`, "g"), STRING_SINGLEQUOTE_PLACERHOLDER);
                        appendSel.append(sel + closing);
                        closestDiv?.append(appendSel);
                    }
                    else if (closestDiv && closestDiv?.classList?.contains(scssVars.labelSlotContainerClassName) && event.data.charCodeAt(0) >= 128 && closestDiv?.textContent?.startsWith(event.data)) {
                        // Firefox has a weird behaviour when you do the input of holding down a character on Mac followed by a number
                        // to get a vowel variant (e.g. ö by holding o and pressing 4).  It puts the new character in the outer div,
                        // and removes the CSS class from the inner span.  If we put the CSS class back, we get the right result:
                        const firstDirectSpan = Array.from(closestDiv.children).find((child) => child.tagName.toLowerCase() === "span") as HTMLSpanElement | undefined || null;
                        firstDirectSpan?.classList.add(scssVars.labelSlotInputClassName);
                    }
                }

                const stateBeforeChanges = cloneDeep(this.appStore.$state);
                // Must increment refactorCount in case the changed content doesn't trigger a noticeable refactor
                // (i.e. in case it doesn't change the number/type of slots);
                // we definitely need to completely redo all the slots if Firefox has deleted a bunch of nodes
                this.refactorCount += 1;
                this.checkSlotRefactoring("", stateBeforeChanges, {useFlatMediaDataCode: true});
            }
        },
        isSlotEmphasised(slot: FlatSlotBase): boolean{
            // Both brackets of a bracketed structure share the same slot id (see generateFlatSlotBases()).
            return isSlotBracketType(slot.type) && slot.id === this.emphasisedBracketsSlotId;
        },

        beforeInput(e: InputEvent) {
            // beforeInput comes to us not the slot, so we must be responsible
            // for remembering the selection at this point:
            this.appStore.mostRecentSelectedText = getEditableSelectionText();
        },

        majorChange(before: SlotsStructure, after: SlotsStructure) : boolean {
            const slotDef = getSlotDefFromInfos({frameId: this.frameId, labelSlotsIndex: this.labelIndex});
            const beforeFlat = generateFlatSlotBases(slotDef, before);
            const afterFlat = generateFlatSlotBases(slotDef, after);
            // Our default behaviour is to discard all AC.  We only keep it if:
            //  - the flat length is the same, AND
            //  - at most one slot has changed
            if (beforeFlat.length == afterFlat.length) {
                let changes = [] as number[];
                for (let i = 0; i < afterFlat.length; i++) {
                    // A change of type is a major change
                    if (beforeFlat[i].type != afterFlat[i].type) {
                        return true;
                    }
                    // One change of code in a code or string slot is allowed: 
                    if (beforeFlat[i].code != afterFlat[i].code) {
                        if (afterFlat[i].type == SlotType.string || afterFlat[i].type == SlotType.code) {
                            changes.push(i);
                        }
                        else {
                            return true;
                        }
                    }
                }
                if (changes.length <= 1) {
                    return false;
                }
            }

            return true;
        },

        // Whether the operators (at any nesting level) differ between two slot structures, which are assumed to be isomorphic.
        haveOperatorsChanged(before: SlotsStructure, after: SlotsStructure) : boolean {
            const slotDef = getSlotDefFromInfos({frameId: this.frameId, labelSlotsIndex: this.labelIndex});
            const operatorCodes = (struct: SlotsStructure) => generateFlatSlotBases(slotDef, struct).filter((flatSlot) => flatSlot.type == SlotType.operator).map((flatSlot) => flatSlot.code).join("\u0000");
            return operatorCodes(before) != operatorCodes(after);
        },

        checkSlotRefactoring(slotUID: string, stateBeforeChanges: any, options?: {skipCursorSetAndStateSave?: boolean, skipStateSaveOnly?: boolean, doAfterCursorSet?: VoidFunction, useFlatMediaDataCode?: boolean, ignoreBlurEditableSlot?: boolean, triggeredByEnter?: boolean, treatAsBlurred?: boolean}) {
            // Slot errors will be check later again. We clear off the notification on the parent (frame header) for slot errors so it can reset the triangle error indicator
            vueComponentsAPIHandler.frameHeaderComponentAPI?.forInstance[this.frameId].setHasErroneousSlot(false);
            // Comments do not need to be checked, so we do nothing special for them, but just enforce the caret to be placed at the right place and the code value to be updated
            const currentFocusSlotCursorInfos = this.appStore.focusSlotCursorInfos;
            const allowed = this.appStore.frameObjects[this.frameId].frameType.labels[this.labelIndex].allowedSlotContent;
            if (allowed !== undefined && [AllowedSlotContent.FREE_TEXT_DOCUMENTATION, AllowedSlotContent.LIBRARY_ADDRESS].includes(allowed) && (currentFocusSlotCursorInfos || options?.skipCursorSetAndStateSave)) {
                if (currentFocusSlotCursorInfos) {
                    const field = this.appStore.frameObjects[this.frameId].labelSlotsDict[this.labelIndex].slotStructures.fields[0] as BaseSlot;
                    // We need to remove zero-width spaces.  Also, Firefox doesn't seem to remove trailing single newlines
                    // like Chrome and Safari do (or at least, not at the same point) so we do it ourselves to enforce consistency.
                    // We don't remove if there are multiple newlines at the end, as we do that to allow the cursor to be beyond the "last" (really penultimate) newline.
                    field.code = (document.getElementById(getLabelSlotUID(currentFocusSlotCursorInfos.slotInfos))?.textContent ?? "")
                        .replace(/\u200B/g, "")
                        .replace(/(?<!\n)\n$/, "");
                    this.$nextTick(() => {
                        if (!options?.skipCursorSetAndStateSave) {
                            setDocumentSelection(currentFocusSlotCursorInfos, currentFocusSlotCursorInfos);
                            options?.doAfterCursorSet?.();
                            this.appStore.saveStateChanges(stateBeforeChanges);
                        }
                    });
                }
                return;
            }

            // When edition on a slot occurs, we need to check if the slots for this label need refactorisation (for example, adding operators, brackets etc will generate split slots).
            // We first retrieve the literal code if the frame label via the DOM (because we do not yet update the state) and parse it the code to slots
            const labelDiv = document.getElementById(this.labelSlotsStructDivId);
            if(labelDiv){ // keep TS happy
                // As we will need to reposition the cursor, we keep a reference to the "absolute" position in this label's slots,
                // so we find that out while getting through all the slots to get the literal code.
                let {uiLiteralCode, focusSpanPos: focusCursorAbsPos, hasStringSlots, mediaLiterals} = getFrameLabelSlotLiteralCodeAndFocus(labelDiv, slotUID, {useFlatMediaDataCode: options?.useFlatMediaDataCode});
                const parsedCodeRes = parseCodeLiteral(uiLiteralCode, {frameType: this.appStore.frameObjects[this.frameId].frameType.type, isInsideString: false, cursorPos: (options?.skipCursorSetAndStateSave || options?.treatAsBlurred) ? undefined : focusCursorAbsPos, skipStringEscape: hasStringSlots, imageLiterals: mediaLiterals});
                const majorChange = this.majorChange(this.appStore.frameObjects[this.frameId].labelSlotsDict[this.labelIndex].slotStructures, parsedCodeRes.slots);
                // Chrome triggers a loss and reset of focus when the slots structure (and only structurally speaking) are changed in the store, typically when inserting operators
                // so might want to ignore the events in this situation (ignore blur fully, and partially ignore refocus as some things in focus() should not be done).
                // The same applies when the structure keeps its shape but an operator's content changes (e.g. typing a second "*" turns the
                // operator "*" into "**", likewise "//" or "=="): that is a major change, so everything is re-rendered and focus is lost just the same.
                const previousSlotStructures = this.appStore.frameObjects[this.frameId].labelSlotsDict[this.labelIndex].slotStructures;
                if(detectBrowser() == "chrome" && (!areSlotStructuresIsomorphic(previousSlotStructures, parsedCodeRes.slots) || (majorChange && this.haveOperatorsChanged(previousSlotStructures, parsedCodeRes.slots)))){
                    this.appStore.ignoreBlurEditableSlot = options?.ignoreBlurEditableSlot??false;
                    this.partialIgnoreRefocus = true;
                }
                this.appStore.frameObjects[this.frameId].labelSlotsDict[this.labelIndex].slotStructures = parsedCodeRes.slots;
                // If this label is a funcdef's formal parameter list, any edit here (renaming a
                // param, adding/removing one, adding/removing a default value) can change what
                // calculateParamPrompt() should show at call sites elsewhere in the document --
                // invalidate its cache so those pick up the change next time they're computed
                // (see the comment on invalidateParamPromptCache() for why this is coarse rather
                // than tracking which specific call sites are affected).
                if (allowed === AllowedSlotContent.ONLY_FORMAL_PARAMS) {
                    invalidateParamPromptCache();
                }
                // Editing an import/from-import frame's module or imported-names list can make new
                // library data (signatures, evidence) resolvable -- warm the underlying fetch caches
                // now rather than waiting for the user to type a call and hit calculateParamPrompt's
                // give-up path while the network round-trip is still in flight (see
                // prefetchImportedLibraryData's own comment for why this is safe to fire-and-forget).
                if (this.appStore.frameObjects[this.frameId].frameType.type === AllFrameTypesIdentifier.import ||
                    this.appStore.frameObjects[this.frameId].frameType.type === AllFrameTypesIdentifier.fromimport) {
                    prefetchImportedLibraryData();
                }
                // The parser can be return a different size "code" of the slots than the code literal
                // (that is for example the case with textual operators which requires spacing in typing, not in the UI)
                focusCursorAbsPos += parsedCodeRes.cursorOffset;
                if (majorChange) {
                    this.refactorCount += 1;
                }
                this.$forceUpdate();
                if (options?.treatAsBlurred) {
                    // We're leaving the slot (e.g. a string just auto-converted to a colour literal on
                    // blur), so there's no cursor position to restore into -- just persist the change as
                    // its own undo step. Only do this when something actually changed here (majorChange,
                    // e.g. the string->colour-literal type change): this runs on every blur of every
                    // string slot, so unconditionally calling saveStateChanges() pushed a spurious no-op
                    // undo/redo diff on every such blur, corrupting the undo stack for whatever edit came
                    // right before it (confirmed via a real CI failure, "Undo test #1" in
                    // scroll-into-view.spec.ts, where one undo silently did nothing before the edit it
                    // should have reverted was undone on the next one).
                    if (majorChange) {
                        this.$nextTick(() => this.appStore.saveStateChanges(stateBeforeChanges));
                    }
                    return;
                }
                this.$nextTick(() => {
                    // If it was a major change, our entire old div element may have been removed
                    // from the tree and re-added, so it's crucial we refetch the new element in
                    // this next tick code:
                    const labelDiv = document.getElementById(this.labelSlotsStructDivId);
                    if (!labelDiv) {
                        // Shouldn't happen, but make Typescript happy:
                        return;
                    }
                    let newUICodeLiteralLength = 0;
                    let foundPos = false;
                    let setInsideNextSlot = false; // The case when the cursor follow a non editable slot (i.e. operator, bracket, quote)
                    // Reposition the cursor now
                    labelDiv.querySelectorAll("." + scssVars.labelSlotInputClassName + ",." + scssVars.labelSlotMediaClassName).forEach((spanElement) => {
                        if(!foundPos){
                            if (spanElement.classList.contains(scssVars.labelSlotMediaClassName)) {
                                // Media literals are considered to be one character wide:
                                newUICodeLiteralLength += 1;
                                // Go on to the next selector item:
                                return;
                            }
                            const spanContentLength = (spanElement.textContent?.replace(/\u200B/g, "")?.length??0);
                            if(setInsideNextSlot || (focusCursorAbsPos <= (newUICodeLiteralLength + spanContentLength) && focusCursorAbsPos >= newUICodeLiteralLength)){
                                if(!setInsideNextSlot && !isElementEditableLabelSlotInput(spanElement)){
                                    setInsideNextSlot = true;
                                }
                                else{
                                    foundPos = true;
                                    if (!options?.skipCursorSetAndStateSave) {
                                        (spanElement as HTMLSpanElement).dispatchEvent(new Event(CustomEventTypes.editableSlotGotCaret));
                                    }
                                    const pos = (setInsideNextSlot) ? 0 : focusCursorAbsPos - newUICodeLiteralLength;
                                    const cursorInfos = {slotInfos: parseLabelSlotUID(spanElement.id), cursorPos: pos};

                                    // We also check here if the changes trigger the conversion of a function call frame into one of the
                                    // keyword-led frame types in keywordFrameConversions (if/while/for/def/etc), i.e. a funccall frame
                                    // whose content starts with a recognised keyword immediately followed by whitespace (so "iffy " for
                                    // example doesn't false-positive). As with the varassign conversion below, this only applies at the
                                    // top level (label 0, not inside a nested bracket/quote) of a funccall frame. Checked ahead of the
                                    // varassign conversion so a keyword prefix always wins over a bare "=" that might also be present in
                                    // the remainder (e.g. "if x = 5" -- however invalid that condition actually is, the user typed a
                                    // keyword, so converting to an if frame is clearly the intended outcome).
                                    const isFunccallTopLevelSlot = this.labelIndex == 0 && !((currentFocusSlotCursorInfos?.slotInfos.slotId??",").includes(","))
                                        && this.appStore.frameObjects[this.frameId].frameType.type == AllFrameTypesIdentifier.funccall;
                                    // Enter never types a character, so there's no real trailing whitespace to match against when the
                                    // user presses Enter right after typing a bare keyword (e.g. "if" then Enter, with nothing else
                                    // typed yet) -- triggeredByEnter (set by onEnterOrTabKeyUp, LabelSlot.vue) uses wordOnlyAtStartRegex
                                    // instead, which doesn't require one, so Enter converts exactly like typing "if " does. The
                                    // performKeywordFrameConversion call below is told there's no real separator character to skip
                                    // over either (separatorLength 0 vs 1), since uiLiteralCode is used completely unpadded either way.
                                    const spaceOrEnterMatch = isFunccallTopLevelSlot ? uiLiteralCode.match(options?.triggeredByEnter ? wordOnlyAtStartRegex : wordSpaceRegex) : null;
                                    // A typed ":" (no space) also completes a bare keyword -- but only for the handful whose own
                                    // fixed label ends in " :" (endsWithColon; see wordColonRegex's comment), checked once the
                                    // matching def is resolved below since the regex alone can't tell which keyword this is yet.
                                    const colonMatch = (isFunccallTopLevelSlot && !options?.triggeredByEnter && !spaceOrEnterMatch) ? uiLiteralCode.match(wordColonRegex) : null;
                                    const isColonTrigger = spaceOrEnterMatch == null && colonMatch != null;
                                    const candidateKeyword = spaceOrEnterMatch ?? colonMatch;
                                    const candidateKeywordDef = (candidateKeyword != null) ? keywordFrameConversions.find((def) => def.keyword === candidateKeyword[1]) : undefined;
                                    const keywordFrameConversionDef = (candidateKeywordDef && (!isColonTrigger || candidateKeywordDef.endsWithColon))
                                        ? candidateKeywordDef
                                        : undefined;

                                    // We also check here if the changes trigger the conversion of a function call frame to a varassign frame (i.e. a funccall frame contains a variable assignment).
                                    // If the parsed code slot structure results in having a first operator (except empty, dot and comma) equals to "=" then we convert, being in a label slot structure of index 0.
                                    // We do not allow a conversion if the focus isn't inside a slot of level 1.
                                    const isVarAssignSlotStructure = (parsedCodeRes.slots.operators.length > 0 && parsedCodeRes.slots.operators
                                        .find((opSlot, index) => (opSlot.code == "=" && parsedCodeRes.slots.operators.slice(0,index).every((opSlot) => ["", ".", ","].includes(opSlot.code)))));
                                    if(candidateKeyword && keywordFrameConversionDef && (keywordFrameConversionDef.isJoint
                                        ? this.isJointKeywordFrameConversionValid(keywordFrameConversionDef.targetType)
                                        : this.isKeywordFrameConversionValid(keywordFrameConversionDef.targetType))){
                                        // Convert right away rather than waiting for typing to pause: that wait
                                        // used to exist purely to avoid a fast-typing race (see startPendingConversion()'s
                                        // doc comment for why converting immediately would otherwise risk dropping
                                        // characters) -- buffering keystrokes during the conversion's own brief async
                                        // gap replaces it, so there's no reason left to delay the conversion itself.
                                        this.startPendingConversion();
                                        // A keyword-frame conversion (if/elif/for/while/etc.) can reparent this frame and/or
                                        // attach/detach joint frames on its parent, reaching beyond this.frameId -- so if
                                        // stateBeforeChanges was captured scoped to just this frame (see LabelSlot.vue's
                                        // onInput()), widen it to a full clone here, before any such mutation has happened,
                                        // so undo/redo still captures every frame this conversion actually touches.
                                        if((stateBeforeChanges as any).__touchedFrameIds !== undefined) {
                                            stateBeforeChanges = this.appStore.cloneStateForUndo();
                                        }
                                        this.performKeywordFrameConversion(keywordFrameConversionDef, candidateKeyword[1].length, uiLiteralCode, stateBeforeChanges, options?.triggeredByEnter ? 0 : 1, {...options, isColonTrigger});
                                    }
                                    else if(isVarAssignSlotStructure && this.labelIndex == 0 && !((currentFocusSlotCursorInfos?.slotInfos.slotId??",").includes(",")) && this.appStore.frameObjects[this.frameId].frameType.type == AllFrameTypesIdentifier.funccall && uiLiteralCode.match(/(?<!=)=(?!=)/) != null){
                                        // We need to break at the slot preceding the first "=" operator.
                                        const breakAtSlotIndex = parsedCodeRes.slots.operators.findIndex((opSlot) => opSlot.code == "=");
                                        // Convert right away -- see the comment in the keyword-conversion branch above.
                                        this.startPendingConversion();
                                        this.clearFocusedTopLevelSlot();

                                        // Change the type of frame to varassign and adapt the content
                                        // (when we change the state in this next line, we need to COPY the FrameType object otherwise undo/redo makes weird changes in the commands)
                                        this.appStore.frameObjects[this.frameId].frameType = cloneDeep(getFrameDefType(AllFrameTypesIdentifier.varassign));
                                        this.appStore.trackFrameConvert(AllFrameTypesIdentifier.varassign);
                                        const newContent: { [index: number]: LabelSlotsContent} = {
                                            // LHS
                                            0: {
                                                slotStructures:{
                                                    fields: parsedCodeRes.slots.fields.slice(0,breakAtSlotIndex + 1),
                                                    operators: parsedCodeRes.slots.operators.slice(0,breakAtSlotIndex)},
                                            },
                                            //RHS are the other fields and operators
                                            1: {
                                                slotStructures:{
                                                    fields: parsedCodeRes.slots.fields.slice(breakAtSlotIndex + 1),
                                                    operators: parsedCodeRes.slots.operators.slice(breakAtSlotIndex + 1),
                                                },
                                            },
                                        };
                                        // Set focus to the right slot (first of RHS)
                                        (newContent[1].slotStructures.fields[0] as BaseSlot).focused = true;

                                        this.appStore.frameObjects[this.frameId].labelSlotsDict = newContent;

                                        // We need to reposition the cursor again, we shoud be in the SAME slot as we were, except that
                                        // we are now in another frame label index (must be 1) and at the first of the slots
                                        const newCursorSlotInfos: SlotCursorInfos = {
                                            slotInfos: {...cursorInfos.slotInfos, labelSlotsIndex: 1, slotId: "0"},
                                            cursorPos: cursorInfos.cursorPos,
                                        };
                                        // The slot we're restoring the cursor into is in the frame we just converted to
                                        // varassign above, so it may take more than one render pass to appear -- see
                                        // finishConversionCursorRestore's own comment for why we wait for it rather
                                        // than assuming a fixed number of ticks is enough.
                                        this.finishConversionCursorRestore(newCursorSlotInfos, stateBeforeChanges, options);
                                    }
                                    else{
                                        if (!options?.skipCursorSetAndStateSave) {
                                            setDocumentSelection(cursorInfos, cursorInfos);
                                            this.appStore.setSlotTextCursors(cursorInfos, cursorInfos);
                                            options?.doAfterCursorSet?.();
                                            // Save changes only when arrived here (for undo/redo)
                                            if(!options?.skipStateSaveOnly){
                                                this.appStore.saveStateChanges(stateBeforeChanges);
                                            }
                                        }
                                    }
                                }                            
                            }
                            else{
                                // We just increment the length by the span content length (spacing for operators should have been dealt with when parsing the code literal)
                                newUICodeLiteralLength += (spanContentLength);
                            }
                        }
                    });
                });
            }
        },

        // Starts buffering keystrokes ahead of a funccall->keyword-frame/varassign conversion that's
        // about to happen immediately (synchronously, right after this returns) but whose target slot
        // won't exist until at least the next render pass (see waitForElementId's doc comment) -- the
        // conversion swaps out the frame's own DOM subtree, so whatever the user types in that gap has
        // nowhere of the old frame's to land, and no new slot yet to land in either. We can't wait for
        // typing to pause and act afterward (that's the 300ms debounce this replaces, and it's exactly
        // the visible delay that prompted this change) -- so instead we intercept those keystrokes at
        // the browser level (before they'd insert into whatever stale element still has focus) and
        // replay them into the real target slot once finishPendingConversion() is called with it.
        // Bumps appStore.pendingSlotConversionCount (exposed to tests via App.vue's data-pending-slot-
        // conversion attribute) so waitForEditorSettled() doesn't consider the editor settled mid-flight.
        startPendingConversion(): void {
            this.pendingConversionBufferActive = true;
            this.pendingConversionBuffer = "";
            this.appStore.pendingSlotConversionCount++;
            document.addEventListener("beforeinput", this.onPendingConversionBeforeInput, true);
            // Safety net: if the target slot never appears (e.g. a bug elsewhere, or the conversion
            // path we started ends up not calling finishPendingConversion for some reason), don't leave
            // every future keystroke in the whole editor silently swallowed forever.
            this.pendingConversionBufferTimeoutId = setTimeout(() => {
                console.warn("Strype: a pending frame conversion's target slot never appeared; discarding any buffered keystrokes and releasing the input listener.");
                this.finishPendingConversion(undefined);
            }, 2000);
        },

        // The capture-phase listener installed by startPendingConversion(): grabs the resolved text of
        // any character-producing input (already resolved through keyboard layout/IME by the time
        // beforeinput fires, unlike keydown) and stops it reaching whatever element it would otherwise
        // have landed in.
        onPendingConversionBeforeInput(event: InputEvent): void {
            if (event.data != null && (event.inputType === "insertText" || event.inputType === "insertCompositionText" || event.inputType === "insertFromPaste")) {
                this.pendingConversionBuffer += event.data;
                event.preventDefault();
                event.stopImmediatePropagation();
            }
        },

        // Ends a pending conversion started by startPendingConversion(): releases the keystroke
        // listener and safety-net timeout, decrements appStore.pendingSlotConversionCount, and -- if
        // targetSlotInfos is given -- replays anything that was buffered into it through the same
        // "content pasted in a slot" pipeline real pastes use (see Commands.vue's
        // createFuncCallFrameFromTypedChar for the same trick used for a single typed character).
        // Pass undefined when there's no slot to receive it (a 0-slot frame type like break/continue,
        // or this instance being unmounted mid-conversion) -- any buffered keystrokes are discarded.
        finishPendingConversion(targetSlotInfos: SlotCoreInfos | undefined): void {
            if (!this.pendingConversionBufferActive) {
                return;
            }
            this.pendingConversionBufferActive = false;
            document.removeEventListener("beforeinput", this.onPendingConversionBeforeInput, true);
            if (this.pendingConversionBufferTimeoutId !== undefined) {
                clearTimeout(this.pendingConversionBufferTimeoutId);
                this.pendingConversionBufferTimeoutId = undefined;
            }
            this.appStore.pendingSlotConversionCount--;
            const buffered = this.pendingConversionBuffer;
            this.pendingConversionBuffer = "";
            if (targetSlotInfos && buffered) {
                document.getElementById(getLabelSlotUID(targetSlotInfos))?.dispatchEvent(new CustomEvent(CustomEventTypes.editorContentPastedInSlot, {detail: {type: "text", content: buffered, skipStateSave: true}}));
            }
        },

        // Whether targetType is currently a valid conversion target for the funccall frame at
        // this.frameId, per keywordFrameConversions. Mirrors the same conditions
        // generateAvailableFrameCommands (store.ts) uses to gate these types in the frame commands
        // pane -- but that function can't be called from here directly (it returns {} whenever
        // state.isEditing is true, which is always the case while this runs).
        isKeywordFrameConversionValid(targetType: string): boolean {
            // getParentOrJointParent() covers the joint case too (a funccall frame is never itself a
            // joint frame, so it just resolves to frame.parentId here, but it's the established helper
            // for "this frame's real containing parent" -- see its own doc comment for the negative-ID
            // container-frame subtlety it already handles).
            const parentId = getParentOrJointParent(this.frameId);
            if(parentId === 0){
                return false;
            }
            if(targetType === AllFrameTypesIdentifier.assert){
                // An assert is only allowed inside a test function, but typed anywhere else it still converts, and the
                // frame is then moved into a new test function (see performKeywordFrameConversion()):
                return TestingSectionAvailable;
            }
            if(this.needsNewTestFunction(targetType)){
                return true;
            }
            if(this.appStore.frameObjects[parentId].frameType.forbiddenChildrenTypes.includes(targetType)){
                // Not allowed right here, but if the type belongs in another section we still convert
                // and then move the frame to where it belongs, as if it had been pasted here --
                // see getSectionRelocationTarget().
                return this.getSectionRelocationTarget(targetType) !== undefined;
            }
            // A plain forbiddenChildrenTypes check (above) already correctly encodes every container
            // restriction that matters for every OTHER type in the table (case-inside-match, and the
            // section-specific types, which get relocated rather than refused: see the container
            // definitions in types.ts). return/global/
            // break/continue are the only ones gated by something else (an ancestor check, not
            // forbiddenChildrenTypes) -- isAncestorGatedFrameTypeAllowed is the shared rule for those,
            // also used by generateAvailableFrameCommands (store.ts).
            return isAncestorGatedFrameTypeAllowed(this.frameId, CaretPosition.below, targetType);
        },

        // For the frame types that belong in a specific section (imports; function/class definitions;
        // main code statements) but aren't allowed at the funccall frame's current location, returns the
        // caret position (in the section they do belong in) where the converted frame should be moved
        // to. Uses the same destinations as pasteMixedPython (pythonToFrames.ts) does for pasted frames.
        // Returns undefined if the type has no such section (e.g. return/global/break/continue, which
        // depend on an enclosing function/loop rather than a section, or case/joint frames, which
        // depend on their parent frame).
        getSectionRelocationTarget(targetType: string): CurrentFrame | undefined {
            const importTypes: string[] = [AllFrameTypesIdentifier.import, AllFrameTypesIdentifier.fromimport, AllFrameTypesIdentifier.library];
            if(importTypes.includes(targetType)){
                // Imports go at the end of the imports section:
                return getLastCaretPosInsideParent(this.appStore.getImportsFrameContainerId);
            }
            if(targetType === AllFrameTypesIdentifier.funcdef || targetType === AllFrameTypesIdentifier.classdef){
                // From the main section, the definitions go at the bottom of the definitions section;
                // from anywhere else (imports, inside a function or class) the closest point is the top:
                return (getFrameSectionIdFromFrameId(this.frameId) === this.appStore.getMainCodeFrameContainerId)
                    ? getLastCaretPosInsideParent(this.appStore.getDefsFrameContainerId)
                    : {id: this.appStore.getDefsFrameContainerId, caretPosition: CaretPosition.body};
            }
            if(mainStatementTypes.includes(targetType)){
                // We only get here when we're outside of main (imports/definitions), and the closest
                // point of main is its top:
                return {id: this.appStore.getMainCodeFrameContainerId, caretPosition: CaretPosition.body};
            }
            return undefined;
        },

        // Whether the frame at this.frameId, once converted to targetType, has to go into a new test function: an assert that
        // isn't inside a test function already, or a statement (see mainStatementTypes) at the top level of the Testing section,
        // which only has room for functions (see TestsContainerDefinition in types.ts).
        needsNewTestFunction(targetType: string): boolean {
            if(!TestingSectionAvailable){
                return false;
            }
            if(targetType === AllFrameTypesIdentifier.assert){
                return !isInsideTestFunction(this.frameId, CaretPosition.below);
            }
            return mainStatementTypes.includes(targetType) && getParentOrJointParent(this.frameId) === this.appStore.getTestsFrameContainerId;
        },

        // Moves the (already converted) frame at this.frameId to the given caret position, which is
        // in a different container than its current parent.
        relocateFrameToCaretPosition(target: CurrentFrame): void {
            const frame = this.appStore.frameObjects[this.frameId];
            const oldParent = this.appStore.frameObjects[frame.parentId];
            oldParent.childrenIds.splice(oldParent.childrenIds.indexOf(this.frameId), 1);
            let newParentId: number;
            let newIndex: number;
            if(target.caretPosition === CaretPosition.body){
                newParentId = target.id;
                newIndex = 0;
            }
            else{
                newParentId = this.appStore.frameObjects[target.id].parentId;
                newIndex = this.appStore.frameObjects[newParentId].childrenIds.indexOf(target.id) + 1;
            }
            this.appStore.frameObjects[newParentId].childrenIds.splice(newIndex, 0, this.frameId);
            frame.parentId = newParentId;
            // The destination section may be collapsed, and the user needs to see the moved frame:
            this.appStore.frameObjects[getFrameSectionIdFromFrameId(this.frameId)].collapsedState = CollapsedState.FULLY_VISIBLE;
            // Likewise if it has gone to My code, which isn't showing while the Testing code is:
            // (or to the Testing code, which isn't showing while My code is):
            const newSectionId = getFrameSectionIdFromFrameId(this.frameId);
            if(newSectionId === this.appStore.getMainCodeFrameContainerId){
                this.appStore.mainSectionShowsTests = false;
            }
            else if(newSectionId === this.appStore.getTestsFrameContainerId){
                this.appStore.mainSectionShowsTests = true;
            }
        },

        // Computes what a new joint frame could be, and where in its root's jointFrameIds it would
        // go, if inserted "directly after" anchor -- where anchor is either a joint-eligible root
        // (if/try/for/while, when it has no relevant joint frame before it) or an existing joint
        // child (elif/except) already attached to some root. The actual "RULE FOR THE JOINTS"
        // narrowing is shared with generateAvailableFrameCommands (store.ts) via
        // filterAllowedJointChildrenAfter -- see isKeywordFrameConversionValid's comment for why
        // generateAvailableFrameCommands itself can't just be called from here directly. Returns
        // undefined if anchor isn't a valid joint-continuation position at all.
        computeJointAttachmentAfter(anchor: FrameObject): JointAttachmentPoint | undefined {
            let rootId: number;
            let allowedJointChildren: string[];
            let nextJointChildId: number;
            let insertIndex: number;
            if(!!anchor.frameType.allowJointChildren){
                // anchor is itself the joint-eligible root: a new joint here would become the first
                // in the chain (or slot in before whatever's already first).
                rootId = anchor.id;
                allowedJointChildren = [...anchor.frameType.jointFrameTypes];
                nextJointChildId = anchor.jointFrameIds[0] ?? -100;
                insertIndex = 0;
            }
            else if(anchor.jointParentId > 0){
                // anchor is itself an existing joint child (elif/except): a new joint here continues
                // the same chain, straight after anchor.
                rootId = anchor.jointParentId;
                const jointParent = this.appStore.frameObjects[rootId];
                allowedJointChildren = [...jointParent.frameType.jointFrameTypes];
                const indexInJointParent = jointParent.jointFrameIds.indexOf(anchor.id);
                nextJointChildId = jointParent.jointFrameIds[indexInJointParent + 1] ?? -100;
                insertIndex = indexInJointParent + 1;
            }
            else{
                // anchor is neither -- not a valid joint-continuation position at all.
                return undefined;
            }

            allowedJointChildren = filterAllowedJointChildrenAfter(
                anchor.frameType.type,
                allowedJointChildren,
                (nextJointChildId === -100) ? undefined : this.appStore.frameObjects[nextJointChildId]
            );

            return {rootId, insertIndex, allowedJointChildren};
        },

        // Resolves where (if anywhere) a joint frame of targetType could attach for the funccall
        // frame at this.frameId, trying two candidate positions in priority order:
        //  1) nested -- the funccall is the last statement inside the body of a joint-eligible root
        //     or one of its existing joint children (e.g. typed at the bottom of an if's own body).
        //     This is the original/primary position and always wins when valid for targetType.
        //  2) after -- the funccall directly (immediately) follows a joint-eligible root as a normal
        //     sibling one level up (e.g. typed on the next line straight after an if, not indented
        //     into its body) -- attaching at the very end of whatever joint chain that root already
        //     has, since nothing else in the data model can sit "after" an existing joint chain
        //     except a normal sibling exactly here. Unlike (1), the funccall need not be the last
        //     child at its own level for this -- moving it into the root's jointFrameIds doesn't
        //     disturb the relative order of whatever else follows it there.
        // (2) is only tried when (1) isn't valid for targetType: an if directly inside another if's
        // still-open body satisfies BOTH positions for the very same funccall frame (nested in the
        // inner if's body, AND directly after the inner if from the outer if's body's point of
        // view) -- the nested reading must win, matching how a plain elif/else typed there would
        // naturally read as continuing the innermost if.
        // Not currently reachable via the frame commands pane shortcuts -- pane-added joints only
        // ever use position (1) (see addFrameWithCommand, store.ts) -- kept that way deliberately
        // for now.
        resolveJointAttachmentPoint(targetType: string): JointAttachmentPoint | undefined {
            const frame = this.appStore.frameObjects[this.frameId];
            const block = this.appStore.frameObjects[frame.parentId];
            const index = block.childrenIds.indexOf(this.frameId);
            if(index === -1){
                return undefined;
            }

            if(index === block.childrenIds.length - 1){
                const nested = this.computeJointAttachmentAfter(block);
                if(nested && nested.allowedJointChildren.includes(targetType)){
                    return nested;
                }
            }

            if(index > 0){
                const prevSibling = this.appStore.frameObjects[block.childrenIds[index - 1]];
                if(!!prevSibling.frameType.allowJointChildren){
                    const tailJointId = prevSibling.jointFrameIds.at(-1);
                    const tailAnchor = tailJointId !== undefined ? this.appStore.frameObjects[tailJointId] : prevSibling;
                    const after = this.computeJointAttachmentAfter(tailAnchor);
                    if(after && after.allowedJointChildren.includes(targetType)){
                        return after;
                    }
                }
            }

            return undefined;
        },

        // Whether targetType (one of elif/else/except/finally) is currently a valid *joint* conversion
        // target for the funccall frame at this.frameId. A joint frame is never a normal child -- see
        // resolveJointAttachmentPoint for the two positions this checks.
        isJointKeywordFrameConversionValid(targetType: string): boolean {
            return this.resolveJointAttachmentPoint(targetType) !== undefined;
        },

        // Given a freshly-parsed SlotsStructure for one label of the frame we just converted into,
        // finds the last non-operator (i.e. actually editable) slot and returns cursor info placing
        // the cursor at its end -- the natural place, since these conversions always fire right as the
        // user finishes typing the keyword (and, for 2-slot splits, the split word) so whatever's been
        // typed so far already has its own cursor at its end. Uses the parser's own flat slot-position
        // mapping (rather than guessing at which field is "last") so this also works correctly when the
        // content contains brackets or a string literal.
        computeKeywordConversionCursorInfos(labelSlotsIndex: number, slots: SlotsStructure, frameType: string): SlotCursorInfos {
            const slotPositions = new Parser().getSlotStartsLengthsAndCodeForFrameLabel(slots, 0, OptionalSlotType.REQUIRED, AllowedSlotContent.TERMINAL_EXPRESSION, {frameType, slotIndex: labelSlotsIndex});
            let targetSlotIdx = -1;
            for(let i = slotPositions.slotIds.length - 1; i >= 0; i--){
                if(slotPositions.slotTypes[i] !== SlotType.operator){
                    targetSlotIdx = i;
                    break;
                }
            }
            return {
                slotInfos: {frameId: this.frameId, labelSlotsIndex, slotId: (targetSlotIdx == -1) ? "0" : slotPositions.slotIds[targetSlotIdx], slotType: (targetSlotIdx == -1) ? SlotType.code : slotPositions.slotTypes[targetSlotIdx]},
                cursorPos: (targetSlotIdx == -1) ? 0 : slotPositions.slotLengths[targetSlotIdx],
            };
        },

        // A funccall frame's content always ends with its own auto-appended, still-empty call brackets
        // (e.g. typing "return 5" into one actually produces the literal "return 5()") -- strips that
        // trailing "()" artifact, shared by performKeywordFrameConversion's splitWord and single-label
        // branches (not its splitAtBrackets branch, which uses those same brackets as real content).
        stripTrailingEmptyFuncCallBrackets(text: string): string {
            return text.endsWith("()") ? text.slice(0, -2) : text;
        },

        // Marks the last (editable) field of newLabelSlotsDict[focusIndex] as focused and returns cursor
        // info placing the cursor at its end -- the shared tail of performKeywordFrameConversion's three
        // content-splitting branches (splitAtBrackets/splitWord/single-label), which otherwise only
        // differ in how they arrive at newLabelSlotsDict and which index ends up as focusIndex.
        focusSplitKeywordConversionLabel(newLabelSlotsDict: {[index: number]: LabelSlotsContent}, focusIndex: number, targetType: string): SlotCursorInfos {
            const slots = newLabelSlotsDict[focusIndex].slotStructures;
            (slots.fields.at(-1) as BaseSlot).focused = true;
            return this.computeKeywordConversionCursorInfos(focusIndex, slots, targetType);
        },

        // Converts the funccall frame at this.frameId into def.targetType, building its new content
        // from whatever followed the keyword in uiLiteralCode. Called immediately once
        // isKeywordFrameConversionValid has confirmed the target type is actually allowed here --
        // the caller (checkSlotRefactoring) has already started buffering keystrokes via
        // startPendingConversion(), which every exit path here must eventually resolve via
        // finishPendingConversion().
        // separatorLength is how many characters immediately after the keyword are the "boundary"
        // that isn't part of any remaining content -- 1 for a real typed space, 0 when the
        // conversion was triggered by Enter instead (no character was actually typed, so uiLiteralCode
        // has nothing there to skip over -- see checkSlotRefactoring's triggeredByEnter option).
        performKeywordFrameConversion(def: KeywordFrameConversionDef, keywordLen: number, uiLiteralCode: string, stateBeforeChanges: any, separatorLength: number, options?: {skipCursorSetAndStateSave?: boolean, doAfterCursorSet?: VoidFunction, triggeredByEnter?: boolean, isColonTrigger?: boolean}): void {
            this.clearFocusedTopLevelSlot();

            if(def.isJoint){
                // elif/else/except/finally are never normal children -- isJointKeywordFrameConversionValid
                // has already confirmed a valid attachment point exists for this exact targetType (either
                // nested or after -- see resolveJointAttachmentPoint), so relocate ourself out of our
                // current parent's normal childrenIds and into the joint-frame chain it resolves to,
                // mirroring addFrameWithCommand's addingJointFrame branch (store.ts). Re-resolving here
                // (rather than threading the earlier result through) is safe and cheap: nothing about the
                // frame tree changes between that check and this call.
                const attachment = this.resolveJointAttachmentPoint(def.targetType) as JointAttachmentPoint;
                const currentFrameObj = this.appStore.frameObjects[this.frameId];
                const oldParent = this.appStore.frameObjects[currentFrameObj.parentId];
                oldParent.childrenIds.splice(oldParent.childrenIds.indexOf(this.frameId), 1);
                this.appStore.frameObjects[attachment.rootId].jointFrameIds.splice(attachment.insertIndex, 0, this.frameId);
                currentFrameObj.parentId = 0;
                currentFrameObj.jointParentId = attachment.rootId;
            }

            // Change the type of frame (when we change the state in this next line, we need to COPY
            // the FrameType object otherwise undo/redo makes weird changes in the commands)
            this.appStore.frameObjects[this.frameId].frameType = cloneDeep(getFrameDefType(def.targetType));
            this.appStore.trackFrameConvert(def.targetType);

            // If this type isn't allowed where the frame currently is (e.g. "import" typed in the main
            // section), move it to the section it belongs in, as if it had been pasted here:
            const currentParentId = this.appStore.frameObjects[this.frameId].parentId;
            if(this.needsNewTestFunction(def.targetType)){
                // An assert outside a test function, or a statement at the top level of the Testing section (where only
                // functions go), goes into a new test function (test_1, test_2...), at the top of the Testing section,
                // which is then the section that is showing:
                this.relocateFrameToCaretPosition({id: this.appStore.addNewTestFunction(), caretPosition: CaretPosition.body});
                const movedFrameId = this.frameId;
                waitForElementId(getFrameHeaderUID(movedFrameId)).then(() => document.getElementById(getFrameHeaderUID(movedFrameId))?.scrollIntoView({block: "nearest"}));
            }
            else if(!def.isJoint && this.appStore.frameObjects[currentParentId].frameType.forbiddenChildrenTypes.includes(def.targetType)){
                const relocationTarget = this.getSectionRelocationTarget(def.targetType);
                if(relocationTarget){
                    this.relocateFrameToCaretPosition(relocationTarget);
                    // Keep the moved frame in view once it has been rendered in its new place
                    // (a caret to focus into may not exist yet, so we scroll to the frame's header):
                    const movedFrameId = this.frameId;
                    waitForElementId(getFrameHeaderUID(movedFrameId)).then(() => document.getElementById(getFrameHeaderUID(movedFrameId))?.scrollIntoView({block: "nearest"}));
                }
            }

            const rawRemainder = uiLiteralCode.slice(keywordLen + separatorLength);

            if(def.slots === 0){
                // No editable content at all for this frame type -- there's nowhere to put a text
                // cursor, so just clear editing state and leave the blue (frame-level) caret
                // positioned wherever such a frame type would land it when inserted normally: inside
                // its own (empty) body for a block type (try/else/finally all allow children), or
                // below it otherwise (break/continue don't) -- see addFrameWithCommand's identical
                // choice of CaretPosition.body vs below (store.ts).
                this.appStore.frameObjects[this.frameId].labelSlotsDict = {};
                this.appStore.setSlotTextCursors(undefined, undefined);
                // No slot exists for this frame type to flush any buffered keystrokes into --
                // discard them (there's nowhere else for them to sensibly go).
                this.finishPendingConversion(undefined);
                if(!options?.skipCursorSetAndStateSave){
                    this.appStore.isEditing = false;
                    this.appStore.toggleCaret({id: this.frameId, caretPosition: this.appStore.getAllowedChildren(this.frameId) ? CaretPosition.body : CaretPosition.below});
                    options?.doAfterCursorSet?.();
                    this.appStore.saveStateChanges(stateBeforeChanges);
                }
                return;
            }

            let newLabelSlotsDict: {[index: number]: LabelSlotsContent};
            let newCursorSlotInfos: SlotCursorInfos;

            if(def.splitAtBrackets){
                // funcdef only: split at "(" ... ")" rather than a keyword. A funccall frame's own
                // structure is always "name(args)", so this naturally reuses whatever's already in its
                // call-brackets as the new frame's params -- no "()" stripping needed here, unlike
                // every other case below (this IS the params bracket, not vestigial boilerplate).
                const openIdx = rawRemainder.indexOf("(");
                const closeIdx = rawRemainder.lastIndexOf(")");
                const nameText = (openIdx == -1) ? rawRemainder : rawRemainder.slice(0, openIdx);
                const paramsText = (openIdx == -1 || closeIdx == -1 || closeIdx < openIdx) ? "" : rawRemainder.slice(openIdx + 1, closeIdx);
                const nameParsed = parseCodeLiteral(nameText, {frameType: def.targetType});
                const paramsParsed = parseCodeLiteral(paramsText, {frameType: def.targetType});
                newLabelSlotsDict = {0: {slotStructures: nameParsed.slots}, 1: {slotStructures: paramsParsed.slots}};
                newCursorSlotInfos = this.focusSplitKeywordConversionLabel(newLabelSlotsDict, (paramsText.trim() !== "") ? 1 : 0, def.targetType);
            }
            else if(def.splitWord){
                // for/with/from-import: split at " in "/" as "/" import " (a keyword-operator boundary,
                // same idea as varassign's "=" split, just done on raw text -- see the comment on the
                // if/while case in checkSlotRefactoring for why a fresh parse-per-side is used instead
                // of slicing parsedCodeRes). Strip a trailing exact "()" first: it's always structurally
                // at the very end regardless of where the split word falls, since it's the func-call's
                // own still-pristine call-brackets in the overwhelmingly common case (this conversion
                // fires the instant the keyword's trailing space completes, normally well before the
                // split word itself is typed -- subsequent typing happens as normal edits *within* the
                // now-already-converted frame's own labels, through that frame type's own existing
                // input handling, not through this conversion again).
                const remainder = this.stripTrailingEmptyFuncCallBrackets(rawRemainder);
                const splitMarker = " " + def.splitWord + " ";
                const splitIdx = remainder.indexOf(splitMarker);
                const leftText = (splitIdx == -1) ? remainder : remainder.slice(0, splitIdx);
                const rightText = (splitIdx == -1) ? "" : remainder.slice(splitIdx + splitMarker.length);
                const leftParsed = parseCodeLiteral(leftText, {frameType: def.targetType});
                const rightParsed = parseCodeLiteral(rightText, {frameType: def.targetType});
                newLabelSlotsDict = {0: {slotStructures: leftParsed.slots}, 1: {slotStructures: rightParsed.slots}};
                newCursorSlotInfos = this.focusSplitKeywordConversionLabel(newLabelSlotsDict, (rightText.trim() !== "") ? 1 : 0, def.targetType);
            }
            else{
                // Single condition/content label (if/while/return/global/raise/match/case/library/
                // import/class): a funccall frame's content always ends with its own auto-appended,
                // still-empty call brackets (e.g. typing "return 5" into one actually produces the
                // literal "return 5()") -- strip that trailing "()" the same way the splitWord/
                // splitAtBrackets branches do, then parse the remainder as this frame's own single label.
                const remainder = this.stripTrailingEmptyFuncCallBrackets(rawRemainder);
                const parsed = parseCodeLiteral(remainder, {frameType: def.targetType});
                newLabelSlotsDict = {0: {slotStructures: parsed.slots}};
                newCursorSlotInfos = this.focusSplitKeywordConversionLabel(newLabelSlotsDict, 0, def.targetType);
            }

            // Any other labels of the target frame type -- e.g. funcdef's own description label, which
            // neither the splitAtBrackets nor splitWord branch above ever touches -- still need a blank
            // slot structure of their own, the same as the normal frame-insertion path (addFrameWithCommand,
            // store.ts) already gives every label; otherwise there's nothing there to navigate/focus into.
            getFrameDefType(def.targetType).labels.forEach((label, index) => {
                if((label.showSlots ?? true) && newLabelSlotsDict[index] === undefined){
                    newLabelSlotsDict[index] = {slotStructures: {fields: [{code: ""}], operators: []}};
                }
            });

            this.appStore.frameObjects[this.frameId].labelSlotsDict = newLabelSlotsDict;

            // A handful of keywords (see enterCaretTarget, KeywordFrameConversionDef) move the caret
            // straight to a frame-level (blue) position, leaving their own expression slot blank, when
            // completed via Enter or (for endsWithColon types like except) a colon rather than a space:
            // that's the user deliberately signalling "I'm done with this line" rather than "let me
            // keep typing the expression".
            const caretOnlyTargetPosition: CaretPosition | undefined =
                (def.enterCaretTarget !== undefined && (options?.triggeredByEnter || (options?.isColonTrigger && def.endsWithColon)))
                    ? def.enterCaretTarget
                    : undefined;

            if(caretOnlyTargetPosition !== undefined){
                (newLabelSlotsDict[0].slotStructures.fields.at(-1) as BaseSlot).focused = false;
                if(!options?.skipCursorSetAndStateSave){
                    // The expression slot's own contenteditable element is still there. But it's not
                    // this span that actually holds real browser focus -- a contenteditable *div*
                    // wrapping the whole label (labelSlotsStructDivId) does (see LabelSlot.vue's
                    // onLoseCaret comment: "the spans don't get focus anymore because the containing
                    // editable div grabs it") -- so clearing the store's own focus/cursor state, or
                    // dispatching editableSlotLostCaret at the span, doesn't actually move real DOM
                    // focus away from it. The established way to do that (see changeCaretWithKeyboard,
                    // store.ts) is to explicitly focus() the target frame caret's own DOM container
                    // instead: the browser then fires a genuine native blur on the still-focused label
                    // div, which runs blurEditableSlot()'s own normal slot-leaving cleanup for us.
                    // checkSlotRefactoring's own cursor-repositioning step (earlier in the same call,
                    // before it even knew this would turn into a keyword conversion) already dispatched
                    // an editableSlotGotCaret request at the old span for wherever the cursor logically
                    // sits -- LabelSlot.vue's onGetCaret() handles that via a debounced setTimeout, so it
                    // can still fire *after* this branch has already finished and left the caret at its
                    // target position, silently re-focusing the slot we just deliberately left blank.
                    // bumpCaretRequestSeq() is the established way to invalidate a still-pending
                    // onGetCaret request (see its use in leftRightKey, store.ts, for the same race).
                    bumpCaretRequestSeq();
                    waitForElementId(getLabelSlotUID(newCursorSlotInfos.slotInfos)).then(() => {
                        this.appStore.setSlotTextCursors(undefined, undefined);
                        this.appStore.isEditing = false;
                        this.appStore.toggleCaret({id: this.frameId, caretPosition: caretOnlyTargetPosition});
                        focusCaretContainerInput(caretOnlyTargetPosition, this.frameId);
                        options?.doAfterCursorSet?.();
                        this.appStore.saveStateChanges(stateBeforeChanges);
                        this.finishPendingConversion(undefined);
                    });
                }
                else{
                    this.finishPendingConversion(undefined);
                }
                return;
            }

            // The slot we're restoring the cursor into is in the frame we just converted into above, so
            // it may take more than one render pass to appear -- see finishConversionCursorRestore's own
            // comment for why we wait for it rather than assuming a fixed number of ticks is enough.
            this.finishConversionCursorRestore(newCursorSlotInfos, stateBeforeChanges, options);
        },

        // Clears the focused flag off whichever top-level (label 0) slot currently has it, ahead of a
        // funccall->keyword-frame/varassign conversion swapping out the frame's content entirely: used
        // by both checkSlotRefactoring's varassign branch and performKeywordFrameConversion.
        clearFocusedTopLevelSlot(): void {
            const focusedSlot = retrieveSlotByPredicate([this.appStore.frameObjects[this.frameId].labelSlotsDict[0].slotStructures], (slot: FieldSlot) => ((slot as BaseSlot).focused??false));
            if(focusedSlot){
                focusedSlot.focused = false;
            }
        },

        // Shared tail of a completed funccall->keyword-frame/varassign conversion (used by both
        // checkSlotRefactoring's varassign branch and performKeywordFrameConversion): waits for
        // newCursorSlotInfos' slot to actually exist (it may take more than one render pass to appear,
        // since the conversion just swapped out the frame's own DOM subtree -- see waitForElementId's
        // doc comment) then restores the cursor/selection there and marks the editor as editing again.
        // setSlotTextCursors alone only updates the Selection/cursor-position bookkeeping -- it does NOT
        // mark the editor as "editing" this frame. Without the setFocusEditableSlot call below, isEditing
        // stays false (as it was left by the setSlotTextCursors(undefined, undefined) call made when the
        // conversion was first detected), so Commands.vue's global keydown handler would treat the very
        // next keystroke as "not currently editing a slot" and create a whole new frame from it instead
        // of typing into the frame we just converted into.
        finishConversionCursorRestore(newCursorSlotInfos: SlotCursorInfos, stateBeforeChanges: any, options?: {skipCursorSetAndStateSave?: boolean, doAfterCursorSet?: VoidFunction}): void {
            waitForElementId(getLabelSlotUID(newCursorSlotInfos.slotInfos)).then(() => {
                if (!options?.skipCursorSetAndStateSave) {
                    setDocumentSelection(newCursorSlotInfos, newCursorSlotInfos);
                    this.appStore.setSlotTextCursors(newCursorSlotInfos, newCursorSlotInfos);
                    this.appStore.setFocusEditableSlot({
                        frameSlotInfos: newCursorSlotInfos.slotInfos,
                        caretPosition: (this.appStore.getAllowedChildren(this.frameId)) ? CaretPosition.body : CaretPosition.below,
                    });
                    options?.doAfterCursorSet?.();
                    // Save changes only when arrived here (for undo/redo)
                    this.appStore.saveStateChanges(stateBeforeChanges);
                    this.finishPendingConversion(newCursorSlotInfos.slotInfos);
                }
                else {
                    this.finishPendingConversion(undefined);
                }
            });
        },

        forwardKeyEvent(event: KeyboardEvent) {
            // The container div of this LabelSlotsStructure is editable. Editable divs capture the key events.
            // We need to forward the event to the currently "focused" (editable) slot.
            // ** LEFT/RIGHT AND UP/DOWN ARROWS (without the meta key pressed for macOS) ARE TREATED SEPARATELY
            // BY THIS COMPONENT, we don't forward related events **
            if(!(isMacOSPlatform() && event.metaKey) && (event.key == "ArrowLeft" || event.key == "ArrowRight"
                || event.key == "ArrowUp" || event.key == "ArrowDown")){
                return;
            }

            // Ignore context menu (we need to let it pass through to be handled by App)
            if(event.key.toLowerCase() == "contextmenu"){
                return;
            }

            if(this.appStore.focusSlotCursorInfos && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() == "a") {
                if (event.type === "keydown") {
                    // On Firefox Ctrl-A doesn't work correctly when processed natively in slots.
                    // So we have to manually implement it.  It selects the entire slot, no matter how deep we were in what kind of slot
                    let slotFields = this.appStore.frameObjects[this.frameId].labelSlotsDict[this.labelIndex].slotStructures.fields;
                    const newFocusSlotId = ("" + (slotFields.length - 1));
                    // We only look for the new type and slot core infos for non-string current location to save unnecessary function calls
                    const newFocusSlotType = evaluateSlotType(getSlotDefFromInfos({frameId: this.frameId, labelSlotsIndex: this.labelIndex}), slotFields.at(-1) as FieldSlot);
                    const newFocusSlotCoreInfo = {frameId: this.frameId, labelSlotsIndex: this.labelIndex, slotId: newFocusSlotId, slotType: newFocusSlotType};
                    const newFocusCursorPos = (retrieveSlotFromSlotInfos(newFocusSlotCoreInfo) as BaseSlot).code.length;
                    // Then anchor: it will either keep the same if we are doing a selection, or change to the same as focus if we are not.
                    const newAnchorSlotId = "0";
                    const newAnchorSlotCoreInfo = {...newFocusSlotCoreInfo, slotId: newAnchorSlotId, slotType: evaluateSlotType(getSlotDefFromInfos({frameId: this.frameId, labelSlotsIndex: this.labelIndex}), slotFields[0])};
                    const newAnchorSlotCursorInfo: SlotCursorInfos = {slotInfos: newAnchorSlotCoreInfo, cursorPos: 0};
                    // Set the new bounds
                    this.$nextTick(() => {
                        document.getElementById(getLabelSlotUID(this.appStore.focusSlotCursorInfos?.slotInfos as SlotCoreInfos))?.dispatchEvent(new Event(CustomEventTypes.editableSlotLostCaret));
                        document.getElementById(getLabelSlotUID(newFocusSlotCoreInfo))?.dispatchEvent(new Event(CustomEventTypes.editableSlotGotCaret));
                        setDocumentSelection(newAnchorSlotCursorInfo, {slotInfos: newFocusSlotCoreInfo, cursorPos: newFocusCursorPos});
                        this.appStore.setSlotTextCursors(newAnchorSlotCursorInfo, {slotInfos: newFocusSlotCoreInfo, cursorPos: newFocusCursorPos});
                    });
                }
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
                return;
            }

            // When some text is cut through *a selection*, we need to handle it fully: we want to handle the slot changes in the store to reflect the
            // text change, but also we need to handle the clipboard, as doing events here on keydown results the browser not being able to get the text
            // cut (since the slots have already disappear, and the action for cut seems to be done on the keyup event)
            if (this.appStore.focusSlotCursorInfos && (event.ctrlKey || event.metaKey) && (event.key.toLowerCase() ==  "x" || event.key.toLowerCase() ==  "c")){
                if (event.type === "keydown") {
                    // There is a selection already, we can directly set the text in the browser's clipboard here
                    const selectionText = getEditableSelectionText();
                    if (selectionText) {
                        // If it's a PNG image literal, we copy the literal content and text to the clipboard:
                        // If it's a sound literal -- most browsers (incl. Safari and Firefox at least) don't allow copying sounds
                        //   as sounds from the browser, so we must fall back on copying the text version.  Can't be pasted into
                        //   other apps, but it will work if pasted back into Strype
                        // Safari also restricts non-PNG so we also use text fallback for non-PNG literals.
                        //
                        // Note: we can't do a write then check because write is asynchronous and if we read the clipboard in a .then()
                        // the browser won't let us access the clipboard because we're no longer responding to a user keypress.  Sigh.
                        const litMatch = selectionText.match(/^load_image\("data:(image\/png);base64,([^"]+)"\)$/);
                        if (litMatch) {
                            const mimeType = litMatch[1];
    
                            // Convert base64 to binary data:
                            const binary = atob(litMatch[2]);
                            const bytes = new Uint8Array(binary.length);
                            for (let i = 0; i < binary.length; i++) {
                                bytes[i] = binary.charCodeAt(i);
                            }
                            const blob = new Blob([bytes], { type: mimeType });
                            const mediaAndTextItem = new ClipboardItem({ [mimeType]: blob });
                            navigator.clipboard.write([mediaAndTextItem])
                                .catch((err) => {
                                    console.error("Clipboard write failed:", err);
                                });
                        }
                        else {
                            // Otherwise we just copy the text:
                            navigator.clipboard.writeText(selectionText)
                                .catch((err) => {
                                    console.error("Clipboard write failed:", err);
                                });
                        }
                        if (event.key.toLowerCase() == "x" && this.appStore.focusSlotCursorInfos) {
                            // Send fake delete key to delete the content:
                            document.getElementById(getLabelSlotUID(this.appStore.focusSlotCursorInfos.slotInfos))
                                ?.dispatchEvent(new KeyboardEvent(event.type, {
                                    key: "Backspace",
                                }));
                        }
                    }
                }
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
                return;
            }
            
            // Plain Space or Tab (no ctrl/meta/alt -- Shift+Tab is allowed, mirroring the frame
            // commands pane below) at the start of a genuinely blank, non-string/comment slot opens
            // the slot shortcuts pane (record image/sound, colour picker) -- see Commands.vue's
            // canOpenSlotShortcutsPane/openSlotShortcutsPane. This must be intercepted here, on the real
            // keydown event (this container div is the actual contenteditable focus target), not on the
            // synthetic copy dispatched to the slot's own span below: calling preventDefault() on that
            // synthetic copy has no effect on the browser's native insertion/navigation for the real
            // event, which is why an earlier attempt to do this from LabelSlot.vue's onKeyDown silently
            // failed to stop the space being typed.
            //
            // Space additionally requires a short delay since the last character was typed into a
            // slot (isSlotShortcutsPaneSpaceDueToDelay) -- a blank slot isn't only reached by
            // deliberately navigating/clicking into one that's already empty, it's also what a
            // keyword/symbolic operator split, a bracket, or a media/colour literal insertion leaves
            // behind, and a script or fast typist can land a space there as the very next character
            // of the same typing burst (e.g. "return 5 + 1": the space before "1" is typed into the
            // fresh blank operand field "+" just split off). Without the delay that space gets
            // hijacked into opening the pane instead of being silently discarded like any other
            // leading space -- see e.g. match-statement.spec.ts/keyword-frame-conversion.spec.ts's
            // regressions this fixed. Tab is never produced as a byproduct of typing, so it isn't at
            // risk of this and doesn't need the delay.
            if(event.type === "keydown" && (event.key === "Tab" || (event.key === " " && isSlotShortcutsPaneSpaceDueToDelay())) && !event.ctrlKey && !event.metaKey && !event.altKey &&
                vueComponentsAPIHandler.commandsComponentAPI?.canOpenSlotShortcutsPane?.()){
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
                vueComponentsAPIHandler.commandsComponentAPI?.openSlotShortcutsPane();
                return;
            }

            if(this.appStore.focusSlotCursorInfos){
                document.getElementById(getLabelSlotUID(this.appStore.focusSlotCursorInfos.slotInfos))
                    ?.dispatchEvent(new KeyboardEvent(event.type, {
                        key: event.key,
                        altKey: event.altKey,
                        shiftKey: event.shiftKey,
                        ctrlKey: event.ctrlKey,
                        metaKey: event.metaKey,
                    }));

                // We want to prevent some events to be handled wrongly twice or at all by the browser and our code.
                // However, for comments (e.g. frame or documentation slot) and string literals, we need to let some navigation event go through otherwise they're blocked as we rely on the browser for them.
                // For macOS we have a specific behaviour to consider: see LabelSlot.vue handleFastUDNavKeys for explanations
                const textHomeEndBehaviourKeys = (isMacOSPlatform() && event.metaKey) ? ["ArrowLeft", "ArrowRight"] : ((!isMacOSPlatform()) ? ["Home", "End"] : []);
                if(this.appStore.allowsKeyEventThroughInLabelSlotStructure ||
                    (textHomeEndBehaviourKeys.includes(event.key) && (this.appStore.frameObjects[this.frameId].frameType.type == AllFrameTypesIdentifier.comment || this.focusSlotCursorInfos?.slotInfos.slotType == SlotType.comment || this.focusSlotCursorInfos?.slotInfos.slotType == SlotType.string))){
                    // A few events need to be handled by the brower solely.
                    // That is, for comments: "PageUp", "PageDown", "Home", "End" (these last 2 for Windows only)
                    // and anytime we set allowsKeyUpThroughInLabelSlotStructure (which we need to reset):
                    this.appStore.allowsKeyEventThroughInLabelSlotStructure = false;
                    return;
                }
                else if (event.key.toLowerCase() == "backspace"
                    || event.key.toLowerCase() == "delete"
                    || event.key.toLowerCase() == "enter"
                    || event.key == "ArrowUp"
                    || event.key == "ArrowDown"
                    || event.key == "Home"
                    || event.key == "End"
                    || event.key == "PageUp"
                    || event.key == "PageDown"
                    || event.key == "Tab"
                    || (isMacOSPlatform() && event.metaKey && textHomeEndBehaviourKeys.includes(event.key))
                    || (event.key == " " && (event.ctrlKey || event.metaKey))) {
                    event.preventDefault();
                    event.stopPropagation();
                    event.stopImmediatePropagation();
                }
            }
        },

        forwardPaste(event: ClipboardEvent){
            // Paste events need to be handled on the parent contenteditable div because FF will not accept
            // forwarded (untrusted) events to be hooked by the children spans. 
            this.appStore.ignoreKeyEvent = true;
            const focusSlotCursorInfos = this.appStore.focusSlotCursorInfos;
            if (event.clipboardData && focusSlotCursorInfos) {
                // First we need to check if it's a media item on the clipboard, because that needs
                // to become a media literal rather than plain text:
                // #v-ifdef STRYPE_PLATFORM == VITE_STANDARD_PYTHON_MODE
                if (preparePasteMediaData(event, (code: string, dataAndDim : MediaDataAndDim) => {
                    // The code is the code to load the literal from its base64 string representation:                    
                    document.getElementById(getLabelSlotUID(focusSlotCursorInfos.slotInfos))
                        ?.dispatchEvent(new CustomEvent(CustomEventTypes.editorContentPastedInSlot, {detail: {type: dataAndDim.itemType, content: code, width: dataAndDim.width, height: dataAndDim.height}}));
                })) {
                    // If pasting image, don't also paste text:
                    return;
                }
                // #v-endif

                interface PastedItem {
                    type: string;
                    content: string;
                }
                const pastedItems : PastedItem[] = [];

                const content = event.clipboardData.getData("Text").trim();
                if (content) {
                    const ms = splitByRegexMatches(content, /(?:load_image|load_sound)\("data:(?:image|audio)[^;]*;base64,[^"]+"\)/);
                    for (let i = 0; i < ms.length; i++) {
                        // We know even values (0, 2) are the plain string parts inbetween regex matches,
                        // and odd values (1, 3) are the parts which matched the regex:
                        if ((i % 2) == 0) {
                            pastedItems.push({type: "text/plain", content: ms[i]});
                        }
                        else {
                            // fish out the details:
                            const details = /data:([^;]+);base64,[^"']+/.exec(ms[i]);
                            if (details) {
                                const dataAndBase64 = details[0];
                                const code = (details[1].startsWith("image") ? "load_image" : "load_sound") + "(\"" + dataAndBase64 + "\")";
                                pastedItems.push({type: details[1], content: code});
                            }
                        }
                    }
                }
                
                // This recurses through the list pasting in order, but adds a double
                // nextTick inbetween each paste event.  The reason we double is that the pasting
                // sometimes uses one nextTick to take effect, so we need an extra one beyond that
                // before we are then readyto paste the next part:
                const pasteIndexThenFollowing = (i : number) => {
                    if (i < pastedItems.length) {
                        // We create a new custom event with the clipboard data as payload, to avoid untrusted events issues
                        if (this.appStore.focusSlotCursorInfos) {
                            document.getElementById(getLabelSlotUID(this.appStore.focusSlotCursorInfos.slotInfos))
                                ?.dispatchEvent(new CustomEvent(CustomEventTypes.editorContentPastedInSlot, { detail: { type: pastedItems[i].type, content: pastedItems[i].content }}));
                            this.$nextTick(() => {
                                this.$nextTick(() => {
                                    pasteIndexThenFollowing(i + 1);
                                });
                            });
                        }
                    }
                };
                pasteIndexThenFollowing(0);
            }
        },        

        onLRKeyDown(event: KeyboardEvent) {
            // We ignore calls from macOS when the meta key is also pressed (we treat this equivalent to home, see LabelSlot.vue handleFastUDNavKeys())
            if(isMacOSPlatform() && event.metaKey){
                return;
            }

            // Because the event handling, it is easier to deal with the left/right arrow at this component level.
            if(this.appStore.focusSlotCursorInfos){
                const {slotInfos, cursorPos} = this.appStore.focusSlotCursorInfos;
                const spanInput = document.getElementById(getLabelSlotUID(slotInfos)) as HTMLSpanElement;
                const spanInputContent = spanInput.textContent ?? "";
                const allowed = this.appStore.frameObjects[this.frameId].frameType.labels[this.labelIndex].allowedSlotContent;

                // If we're trying to go off the bounds of this slot
                // For comments, if there is a terminating line return, we do not allow the cursor to be past it (cf LabelSlot.vue onEnterOrTabKeyUp() for why)
                // We can "push" one half a bracket pair only with "Alt" (or Ctrl on macOS) + arrow within the same level.                
                if((cursorPos == 0 && event.key==="ArrowLeft") 
                        || (((cursorPos >= spanInputContent.replaceAll(/\u200B/g, "").length) || (allowed == AllowedSlotContent.FREE_TEXT_DOCUMENTATION && spanInputContent.endsWith("\n") && cursorPos == spanInputContent.length - 1)) && event.key==="ArrowRight")) {
                    // DO NOT request a loss of focus here, because we need to be able to know which element of the UI has focus to find the neighbour in this.appStore.leftRightKey()
                    if((event.altKey && !isMacOSPlatform()) || (event.ctrlKey && isMacOSPlatform())){
                        this.checkAndDoPushBracket(this.appStore.focusSlotCursorInfos, event.key==="ArrowLeft");
                    }
                    else{
                        this.appStore.isSelectingMultiSlots = event.shiftKey;
                        this.appStore.leftRightKey({key: event.key, isShiftKeyHold: event.shiftKey}).then(() => {
                        // If we are doing a selection, we need to reflect this in the UI
                            if(event.shiftKey){
                                setDocumentSelection(this.appStore.anchorSlotCursorInfos as SlotCursorInfos, this.appStore.focusSlotCursorInfos as SlotCursorInfos);                     
                            }
                        });       
                    }
                    this.appStore.ignoreKeyEvent = false;                 
                }
                // If a key modifier (ctrl, shift or meta) is pressed, we don't do anything special (browser handles it),
                // note that alt is handled separately and because of Chrome and FF are using alt+arrows for browser's navigation, we blocked it.
                else if(event.ctrlKey || event.shiftKey || event.metaKey || event.altKey){      
                    if((event.altKey && !isMacOSPlatform()) || (event.ctrlKey && isMacOSPlatform())){
                        event.preventDefault();
                        event.stopImmediatePropagation();
                    }              
                    return;
                }
                else {
                    //no specific action to take, we just move the cursor to the left or to the right
                    this.appStore.isSelectingMultiSlots = false; // reset flag
                    // Note that moving the cursor doesn't always mean move by 1: it depends on the characters' encoding.
                    // If we move forward, we bypass the current grapheme, if we move backwards, we bypass the grapheme before the current one.
                    // (We don't need to worry about goint outbounds since that's already taken care of by other methods, but still need a particular
                    // case for when we're at the end of the slot and we go left, there is no "current" grapheme at this position.)
                    const newCursorPos = (event.key == "ArrowRight")
                        ? cursorPos + getGraphemeLength(spanInputContent, cursorPos, "current")
                        : cursorPos - getGraphemeLength(spanInputContent, cursorPos, "before" );
                    const slotCursorInfo: SlotCursorInfos = {slotInfos: slotInfos, cursorPos: (newCursorPos)};
                    setDocumentSelection(slotCursorInfo, slotCursorInfo);
                    // The store must be updated now rather than by the (asynchronous) "selectionchange" event:
                    // another arrow key press can be handled before it, and would then move from the old position.
                    this.appStore.setSlotTextCursors(slotCursorInfo, slotCursorInfo);
                }
                event.preventDefault();
                event.stopImmediatePropagation();  
            }                      
        },
        
        slotUpDown(event: KeyboardEvent) {
            if (!this.isFocused || !this.appStore.isEditing) {
                return;
            }
            event.stopPropagation();
            event.stopImmediatePropagation();
            event.preventDefault();
            
            if (!(event.shiftKey || event.metaKey || event.altKey || event.ctrlKey)) {
                for(const subSlot of this.subSlots){
                    const subSlotCoreInfos = {frameId: this.frameId, labelSlotsIndex: this.labelIndex, slotId: subSlot.id, slotType: subSlot.type};
                    if(vueComponentsAPIHandler.labelSlotComponentAPI?.forInstance[getLabelSlotUID(subSlotCoreInfos)]?.handleUpDown(event)){
                        // Consumed by focused slot which is showing autocomplete:
                        return;
                    }
                }               
            }
            
            if (!(event.metaKey || event.altKey || event.ctrlKey)) {
                // Try to move up/down within this item, if we have wrapped:
                const spans = document.getElementById(getFrameHeaderUID(this.frameId))?.querySelectorAll("span." + scssVars.labelSlotInputClassName + "[contenteditable=\"true\"]") as NodeListOf<HTMLSpanElement>;
                if (spans.length > 0) {
                    const dest = handleVerticalCaretMove(Array.from(spans), event.key == "ArrowUp" ? "up" : "down");
                    if (dest) {
                        const infos = {slotInfos: parseLabelSlotUID(dest.span.id), cursorPos: dest.offset};
                        const anchor = (event.shiftKey ? this.appStore.anchorSlotCursorInfos : undefined) ?? infos; 
                        this.appStore.setSlotTextCursors(anchor, infos);
                        setDocumentSelection(anchor, infos);
                        this.appStore.setFocusEditableSlot({
                            frameSlotInfos: infos.slotInfos,
                            caretPosition: (this.appStore.getAllowedChildren(this.frameId)) ? CaretPosition.body : CaretPosition.below,
                        });
                        return;
                    }
                }
                
                if (event.shiftKey) {
                    // If shift is pressed, we don't leave for a frame cursor:
                    return;
                }
            }
            // Otherwise we move to an adjacent frame cursor.
            // Special case: if we are the project doc frame, up doesn't do anything and down has to not go beneath us, but rather into the imports
            let isProjectDoc = this.appStore.frameObjects[this.frameId].frameType.type == AllFrameTypesIdentifier.projectDocumentation;
            if (isProjectDoc && event.key == "ArrowUp") {
                // Do nothing further; up can't go anywhere:
                return;
            }
            
            // Moving via the keyboard supersedes any earlier, still-pending LabelSlot.vue
            // onGetCaret() request (see bumpCaretRequestSeq()'s doc comment) -- otherwise, if one was
            // queued (e.g. checkSlotRefactoring's own cursor-restoring editableSlotGotCaret dispatch,
            // which fires on every keystroke including Enter, regardless of whether anything ended up
            // converting), its deferred callback can fire after we've already left this slot and blindly
            // re-focus it underneath us, silently undoing the very navigation this method just performed
            // (isEditing flips back to true with nothing focused to show for it). Mirrors leftRightKey's
            // identical guard (store.ts) for the same reason.
            bumpCaretRequestSeq();
            this.appStore.isEditing = false;
            this.appStore.isSelectingMultiSlots = false;
            document.getSelection()?.removeAllRanges();

            //If the up arrow is pressed you need to move the caret as well.
            if(event.key == "ArrowUp") {
                this.appStore.changeCaretPosition(event.key);
            }
            else{
                if (isProjectDoc) {
                    // We want the section after the project doc:
                    const newCaretId = this.appStore.frameObjects[0].childrenIds[1];
                    const newCaretPosition = CaretPosition.body;
                    this.appStore.toggleCaret({id: newCaretId, caretPosition: newCaretPosition});
                }
                else if (this.appStore.isCurrentFrameCollapsedClassOrFunction){
                    // If we are leaving the content of a class or function def frame, and that frame is *fully collapsed*, we need to go below.
                    this.appStore.toggleCaret({id: this.frameId, caretPosition: CaretPosition.below});
                    // In order to keep a coherence between our state's focus information and the internal browser active element,
                    // we explicitly set the focus on the frame cursor that holds it now.
                    focusCaretContainerInput(CaretPosition.below, this.frameId);
                }
                else {
                    // Restore the caret visibility
                    this.appStore.frameObjects[this.appStore.currentFrame.id].caretVisibility = this.appStore.currentFrame.caretPosition;
                    this.$nextTick(() => document.dispatchEvent(new CustomEvent(CustomEventTypes.scrollCaretIntoView, {})));
                    // In order to keep a coherence between our state's focus information and the internal browser active element,
                    // we explicitly set the focus on the frame cursor that holds it now.
                    focusCaretContainerInput(this.appStore.currentFrame.caretPosition, this.frameId);
                }
            }
        },

        checkAndDoPushBracket(focusSlotCursorInfos: SlotCursorInfos, isToPushLeft: boolean): void {
            // We can "push" only one half a bracket pair with "Alt" (or Ctrl on macOS) + arrow 
            // so the bracket is moved past or after its neigbouring "token".
            // A token can be: an operator, a bracketed structure, a string, a slot code, a media slot.
            // At this stage, the key modifier is already validated: we need to make sure 
            // we are actually near a bracket, and that it can be pushed.
            let pushBracket = false, bracketSlotSpanId = "";
            const slotInfos = focusSlotCursorInfos.slotInfos;
  
            const {parentId, slotIndex} = getSlotParentIdAndIndexSplit(slotInfos.slotId);
            const parentSlot = retrieveSlotFromSlotInfos({...slotInfos, slotId: parentId, slotType: SlotType.code});                    
            let isNextToBracket = false, skipFirstNeighbour = false;
            let neighbourSlotInfosToCheck = {...slotInfos};
            let bracketToPush = "";

            // The case we are at the beginning [resp. at the end] of a slot and we want to push left [resp. right]:
            // 1) is the token on our left [resp. right] a bracket, there are 2 cases to distinguish:   
            // 1.a) are we after a closing bracket [resp. before an opening bracket] ? (i.e. our immediate neighbour is a bracketed structure)
            // 1.b) are we after an opening bracket [resp. before a closing bracket] ? (i.e. we are in the first [resp. last] slot of a bracketed structure)
            const immediatePrevNeighbourSlotInfo = getFlatNeighbourFieldSlotInfos(slotInfos, !isToPushLeft, true);
            const isNextToExternalStructBracket = (immediatePrevNeighbourSlotInfo != null && immediatePrevNeighbourSlotInfo.slotType == SlotType.bracket);
            const isNextToInternalStructBracket =  !isNextToExternalStructBracket && slotInfos.slotId.includes(",") && evaluateSlotType(getSlotDefFromInfos(slotInfos), parentSlot) == SlotType.bracket && ((isToPushLeft) ? slotIndex == 0 : slotIndex == (parentSlot as SlotsStructure).fields.length - 1);
            isNextToBracket = isNextToExternalStructBracket || isNextToInternalStructBracket;
            if(isNextToBracket) {
                // Set the slot infos of the neighbour slot to check: that is the slot just preceding [resp. following] the bracketed structure we are in now
                neighbourSlotInfosToCheck = getFlatNeighbourFieldSlotInfos(slotInfos, !isToPushLeft) as SlotCoreInfos;
                const firstNeighbourSlotLevel = neighbourSlotInfosToCheck.slotId.split(",").length;
                // If the neighbour is empty and separated from the bracket by an empty operator, we should look beyond 
                // (because that push wouldn't be effective, it would render the same expression).
                // Also, we cannot push the bracket inside an inner bracketed/string structure, otherwise pair nesting would be broken: we bypass it
                skipFirstNeighbour = ((isToPushLeft && getSlotParentIdAndIndexSplit(neighbourSlotInfosToCheck.slotId).slotIndex > 0) 
                                || (!isToPushLeft && getSlotParentIdAndIndexSplit(neighbourSlotInfosToCheck.slotId).slotIndex < getFrameParentSlotsLength(neighbourSlotInfosToCheck) - 1))
                            && (retrieveSlotFromSlotInfos(neighbourSlotInfosToCheck) as BaseSlot).code.length == 0
                            && getFlatNeighbourFieldSlotInfos(neighbourSlotInfosToCheck, !isToPushLeft) != null; // there is more to check beyond
                            
                if(skipFirstNeighbour) {
                    neighbourSlotInfosToCheck = getFlatNeighbourFieldSlotInfos({...slotInfos, slotId: neighbourSlotInfosToCheck.slotId}, !isToPushLeft) as SlotCoreInfos;
                    // If we now end up inside a structure, a string, a media slot, we need to go before [resp. after] that structure
                    if(neighbourSlotInfosToCheck.slotId.split(",").length > firstNeighbourSlotLevel || neighbourSlotInfosToCheck.slotType == SlotType.string || neighbourSlotInfosToCheck?.slotType == SlotType.media){
                        const {parentId: grandParentId,slotIndex: grandParentIndex} = (isNextToExternalStructBracket) 
                            ? ((neighbourSlotInfosToCheck.slotType == SlotType.string || neighbourSlotInfosToCheck.slotType == SlotType.media) 
                                ? getSlotParentIdAndIndexSplit(neighbourSlotInfosToCheck.slotId) 
                                : getSlotParentIdAndIndexSplit(getSlotParentIdAndIndexSplit(neighbourSlotInfosToCheck.slotId).parentId))
                            : getSlotParentIdAndIndexSplit(parentId);
                        const skipStructreOffset = (isNextToExternalStructBracket) ? 1 : 3;
                        neighbourSlotInfosToCheck.slotId = getSlotIdFromParentIdAndIndexSplit(grandParentId, grandParentIndex + ((isToPushLeft) ? skipStructreOffset * -1 : skipStructreOffset));
                    }
                }
                bracketSlotSpanId = getLabelSlotUID((isNextToExternalStructBracket)
                    ? {...(immediatePrevNeighbourSlotInfo as SlotCoreInfos), slotType: (isToPushLeft) ? SlotType.closingBracket : SlotType.openingBracket}
                    : {...slotInfos, slotId: parentId, slotType: (isToPushLeft) ? SlotType.openingBracket :  SlotType.closingBracket});
                bracketToPush = document.getElementById(bracketSlotSpanId)?.textContent??"";
            }

            // 2) if we are after [resp. before] a bracket, now we check if we can push that bracket to the left [resp. right]:
            // it is possible if the neighbour slot of the bracket is not empty AND not first [resp. last] of its level
            // OR if we have skipped the first neighbour
            if(isNextToBracket){
                if(skipFirstNeighbour){
                    pushBracket = true;
                }
                else {
                    const neighbourSlot = retrieveSlotFromSlotInfos(neighbourSlotInfosToCheck);
                    // When we push right, we need to know the neighbour's parent last slot child.
                    // If the neighbour's slot index isn't showing a bracketed structure, we look directly inside the label slot structure,
                    // if not, we check with the parent slot (that is then by definition a bracketed structure itself).
                    const neighbourContainerSlotLastChildIndex  = (neighbourSlotInfosToCheck.slotId.includes(","))
                        ? (retrieveSlotFromSlotInfos({...neighbourSlotInfosToCheck, slotId: getSlotParentIdAndIndexSplit(neighbourSlotInfosToCheck.slotId).parentId}) as SlotsStructure).fields.length - 1
                        : this.appStore.frameObjects[neighbourSlotInfosToCheck.frameId].labelSlotsDict[neighbourSlotInfosToCheck.labelSlotsIndex].slotStructures.fields.length - 1; 
                    const neighbourContainerSlotIndexToCheck = (isToPushLeft) ? 0 : neighbourContainerSlotLastChildIndex;
                    pushBracket = (neighbourSlot as BaseSlot).code.length > 0 || !new RegExp("^" + neighbourContainerSlotIndexToCheck + "$|," + neighbourContainerSlotIndexToCheck + "$").test(neighbourSlotInfosToCheck.slotId);
                }
            }
            
            if(pushBracket){
                // To faciliate the code refactoring, we follow this approach: we clear off the full label slot structure, put the amended content in a new single slot,
                // and refactor the slots to let our refactoring splitting up operators, brackets etc as normal.
                let resultingCode = "", newCursorPosition = 0;
                const neighbourToPushInSlotSpanId = getLabelSlotUID({...slotInfos, slotId: neighbourSlotInfosToCheck.slotId});
                const mediaSlotsPosAndValue: {pos: number, code: string}[] = [];
                document.getElementById(this.labelSlotsStructDivId)?.querySelectorAll("." + scssVars.labelSlotInputClassName + ",." + scssVars.labelSlotMediaClassName).forEach((slotHTMLElement) => {
                    // We concatenate the slots's content of this label slot structure (bar the zero-width spaces),
                    // but when we find the bracket we need to push, we ignore that slot and 
                    // - change the currently-being-built resultCode to reflect a "push to the left "
                    // - or flag we passed the bracket, then add the bracket in the next slot to reflect a "push to the right".
                    // NOTE FOR STRING LITERALS: we need to carefully parse the string literal quotes slots.
                    // NOTE FOR MEDIA SLOTS: they should be kept in the code, we only insert their code equivalent back into resultingCode when we are done with parsing.
                    // In the meantime, we keep a list of the media, their expected positions (with the 1 char wide system), and use that also for knowing how many 1 char wide cursor offset we need to 
                    // account for (because resultingCode won't include anything for the media slot during the parsing)
                    if (slotHTMLElement.classList.contains(scssVars.labelSlotMediaClassName)) {
                        // When we encounter a media slot, we ignore it for the time being in the resultingCode, 
                        // but we save its code equivalent and its position in mediaSlotsPosAndValue, which will be used later
                        // to account for the media slot 1 char width when we check the new text cursor position, and to insert
                        // the media slots' code back in resultingCode at their position when we are done with parsing the slots struct.
                        // When getting the position, we also need to add up +1 for every previously found media slots, since each takes
                        // 1 char width and will make an offset when added back in the resultingCode...
                        mediaSlotsPosAndValue.push({pos: resultingCode.length + mediaSlotsPosAndValue.length, code: (slotHTMLElement as HTMLImageElement).dataset.code as string});
                        // Go on to the next selector item:
                        return;
                    }
                    if(slotHTMLElement.id !== bracketSlotSpanId){
                        if(isToPushLeft && slotHTMLElement.id == neighbourToPushInSlotSpanId){
                            // We are pushing left: if we are now at the neighbour slot we wanted to push the slot in, 
                            // we need to append the pushed bracket to the span content here (the actual bracket span will be ignored)
                            const spanText = (slotHTMLElement.textContent??"").replace("\u200b","");
                            //newCursorPosition = resultingCode.length + ((skipFirstNeighbour) ? spanText.length + 1 : spanText.length);
                            newCursorPosition = resultingCode.length + ((skipFirstNeighbour) ? spanText.length + 1 : 1);
                            resultingCode += (((skipFirstNeighbour) ? spanText :  "") + bracketToPush + ((skipFirstNeighbour) ? "" : spanText));
                        }
                        else if(!isToPushLeft && slotHTMLElement.id == neighbourToPushInSlotSpanId){
                            // We are pushing right: if we are now at the neighbour slot we wanted to push the slot in, 
                            // we need to prepend the pushed bracket to the span content here (the actual bracket span was ignored)
                            const spanText = (slotHTMLElement.textContent??"").replace("\u200b","");
                            newCursorPosition = resultingCode.length + ((skipFirstNeighbour) ? 0 : spanText.length);
                            resultingCode += (((skipFirstNeighbour) ? "" : spanText) + bracketToPush + ((skipFirstNeighbour) ? spanText : ""));
                        }
                        else{
                            let spanText = slotHTMLElement.textContent??"";
                            const spanSlotType = parseLabelSlotUID(slotHTMLElement.id).slotType;
                            if(spanSlotType == SlotType.openingQuote || spanSlotType == SlotType.closingQuote) {
                                // We take care of the string literal quotes: they need to be in the Python raw format to be showing fine when the code is parsed
                                const quote = (UIDoubleQuotesCharacters.includes(spanText)) ? "\"" : "'";
                                spanText = quote;
                            }
                            resultingCode += spanText.replace("\u200b","");
                        }
                    }                
                });

                // Now we deal with the media slots: update the new cursor position to account for the media slots, and update the resutingCode with the media slots
                // data code value (Strype will be able to interpret this properly).
                // If we have listed any media slots positions *before* the new cursor position computed above, we need to account them:
                // each media slot is equivalent to 1 character width, so we should add them up to the new cursor position.
                newCursorPosition += (mediaSlotsPosAndValue.filter((mediaSlotPosAndValueObj) => mediaSlotPosAndValueObj.pos < (newCursorPosition + ((isToPushLeft) ? 0 : 1))).length);
                let mediaSlotDataCodeOffset = 0;
                mediaSlotsPosAndValue.forEach((mediaSlotPosAndValueObj) => {
                    resultingCode = resultingCode.substring(0, mediaSlotPosAndValueObj.pos + mediaSlotDataCodeOffset)
                        + mediaSlotPosAndValueObj.code 
                        + resultingCode.substring(mediaSlotPosAndValueObj.pos + mediaSlotDataCodeOffset);
                    // Since we have treated the media slots position as a 1 character width content, we need to deduct 1 to
                    // the media slot data code length so we can align the positions with the actual content in resultingCode properly
                    mediaSlotDataCodeOffset += (mediaSlotPosAndValueObj.code.length - 1);
                });    

                const stateBeforeChanges = cloneDeep(this.appStore.$state);
                // Since we redo *all* the slots of the current labelSlots structure, we need to 1) only keep 1 slot in the structure, remove all operators
                // and insert the resultingCode in the slot we kept. The slot structure will be refactored again in the next tick.
                this.appStore.frameObjects[slotInfos.frameId].labelSlotsDict[slotInfos.labelSlotsIndex].slotStructures.fields.splice(1);
                (this.appStore.frameObjects[slotInfos.frameId].labelSlotsDict[slotInfos.labelSlotsIndex].slotStructures.fields[0] as BaseSlot).code = resultingCode;
                this.appStore.frameObjects[slotInfos.frameId].labelSlotsDict[slotInfos.labelSlotsIndex].slotStructures.operators.splice(0);
                this.appStore.focusSlotCursorInfos = {slotInfos: {...slotInfos, slotId: "0", slotType: SlotType.code}, cursorPos: newCursorPosition};
                this.$nextTick(() => this.checkSlotRefactoring(getLabelSlotUID(this.appStore.focusSlotCursorInfos?.slotInfos as SlotCoreInfos), stateBeforeChanges, {useFlatMediaDataCode: true}));
            }
        },

        onFocus(){
            if(!this.partialIgnoreRefocus){
                // For import frames, we need to make a special check: we can only change the part after "as", which is an operator.
                this.labelSlotsStructFlatIdentifiersArrayBeforeFocusLoss = (this.appStore.frameObjects[this.frameId].frameType.type == AllFrameTypesIdentifier.import)
                    ? getImportFrameNameBindings(this.frameId)
                    : getFlatCodeSlotsInLabelStruct(this.appStore.frameObjects[this.frameId].labelSlotsDict[this.labelIndex].slotStructures, {[SlotType.media]: "<media>", [SlotType.string]: "<str>"});                
            }
            else{
                this.partialIgnoreRefocus = false;
            }        

            this.updatePrependText();
            // When the application gains focus again, the browser might try to give the first span of a div the focus (because the div may have been focused)
            // even if we have the blue caret showing. We do not let this happen.
            if(this.appStore.ignoreFocusRequest && this.appStore.focusSlotCursorInfos == undefined){
                document.getElementById(this.labelSlotsStructDivId)?.blur();               
            }
            this.appStore.ignoreFocusRequest = false;
        },

        blurEditableSlot(){
            // If a request to ignore the loss of focus has been made, we return right away but reset the flag
            if(this.appStore.ignoreBlurEditableSlot) {
                this.appStore.ignoreBlurEditableSlot = false;
                return;
            }
            
            this.updatePrependText();
            // If a flag to ignore editable slot focus is set, we just revert it and do nothing else
            if(this.appStore.bypassEditableSlotBlurErrorCheck){
                this.appStore.bypassEditableSlotBlurErrorCheck = false;
                return;
            }

            // We check if the loss of focus can trigger the "rename" identifiers popup:
            this.checkAndShowRenameIdentifiersPopup();
            
            // When the div containing the slots loses focus, we need to also notify the currently focused slot inside *this* container
            // that the caret has been "lost" (since a contenteditable div won't let its children having/loosing focus)
            if(document.activeElement?.id === this.labelSlotsStructDivId){
                // We don't lose focus that's from an outside event (like when the browser itself loses focus)
                // cf https://stackoverflow.com/questions/24638129/javascript-dom-how-to-prevent-blur-event-if-focus-is-lost-to-another-window
                this.appStore.ignoreFocusRequest = true;
                return;

            }
            this.appStore.ignoreKeyEvent = false;
            if(this.appStore.focusSlotCursorInfos && this.appStore.focusSlotCursorInfos.slotInfos.frameId == this.frameId 
                && this.appStore.focusSlotCursorInfos.slotInfos.labelSlotsIndex == this.labelIndex){
                // This call is necessary for when the focus is lost in a slot to get back on non-edition mode (seeing the blue caret).
                // However, with Firefox, there is an issue* if we also call that to go from one frame's slot to another frame's slot directly.
                // We can know we are in this situation by comparing the current document selection and our focus infos: if they match,
                // we are leaving a slot to be in non-edition mode, if they don't we are going from one slot to another frame's slot.
                // In the case we don't have a selection (in an empty slot) we can still dispatch the event.
                // (*) it seems that with Firefox, the actual document selection is already changed before we blurred.
                const documentNodeSelectedId = (document.getSelection()?.focusNode?.parentElement?.id) ?? "";
                const documentNodeSelectedSlotInfos = (documentNodeSelectedId.length > 0) ? parseLabelSlotUID(documentNodeSelectedId) : null;
                const documentNodeSelectionFocusOffset = (document.getSelection()?.focusOffset) ?? -1;
                if(documentNodeSelectedSlotInfos == null || (documentNodeSelectedSlotInfos != null && documentNodeSelectionFocusOffset > -1 
                    && areSlotCoreInfosEqual(this.appStore.focusSlotCursorInfos.slotInfos, documentNodeSelectedSlotInfos) 
                    && this.appStore.focusSlotCursorInfos.cursorPos == documentNodeSelectionFocusOffset)){
                    document.getElementById(getLabelSlotUID(this.appStore.focusSlotCursorInfos.slotInfos))
                        ?.dispatchEvent(new CustomEvent(CustomEventTypes.editableSlotLostCaret));
                }
                
                // We should only check for errors if we are actually blurring the focus.  Otherwise
                // this can be called when we move from the next frame cursor (where the browser
                // things this slot still has focus) to a new slot, which is much later than we intend:
                this.updatePrependTextAndCheckErrors();
            }

            
        },
        
        updatePrependText() {
            if (this.prependSelfWhenInClass) {
                const isInClass = useStore().frameObjects[getParentId(useStore().frameObjects[this.frameId])]?.frameType.type == AllFrameTypesIdentifier.classdef;
                if (!isInClass) {
                    this.prependText = "";
                }
                else {
                    const empty = this.subSlots.length == 0 || !this.subSlots.some((s) => s.code !== "");
                    this.prependText = (this.isFocused() || !empty) ? "self," : "self";
                }
            }
            else {
                this.prependText = "";
            }
        },

        updatePrependTextAndCheckErrors() {
            this.updatePrependText();
            // When the label slots structure loses focus, we may need to check the errors. 
            // This happens when we move to anywhere BUT the same frame (so for example, in another label slots structure of that frame).
            // However, we do not know where we move at this stage, so we will keep trace of in which frame we were, and wait a bit to check who has focus: a slot, or anything else.
            // If it's a slot that has focus, then we check whether it belongs to the same frame or not than the frame we left.
            this.appStore.lastBlurredFrameId = this.frameId;
            setTimeout(() => {
                // Need to check if frame still exists because it may have been deleted after blurring:
                if(this.frameId != ((this.appStore.focusSlotCursorInfos?.slotInfos.frameId)??-1) && this.appStore.lastBlurredFrameId in this.appStore.frameObjects){
                    this.appStore.lastAddedFrameIds = -1;
                    checkCodeErrors(this.appStore.lastBlurredFrameId);
                }
            }, 200);
        },

        async checkAndShowRenameIdentifiersPopup() {
            // We may show the popup when :
            // 1) we are on a label slots struct that reflects the corresponding frame's label type (FrameLabel) "isIdentifierDefsContainer" property is set to true,
            // 2) we have the same number of elements in both old and new identifiers list
            // 3) we detect that some of the variables' (old) name is used in the code
            // (The conditional test below fo labelIndex to exist should not happen, but tests suggested we may have a situation when the frame isn't "completed")
            const thisFrame = this.appStore.frameObjects[this.frameId];
            const frameType = thisFrame?.frameType;
            if(thisFrame && frameType && this.labelIndex < frameType.labels.length && frameType.labels[this.labelIndex].isIdentifierDefsContainer){
                // The first condition is met, but for import frames, we need to make a special check: we can only change the part after "as", which is an operator.
                const newIdentifierNamesFlatArray = (thisFrame.frameType.type == AllFrameTypesIdentifier.import)
                    ? getImportFrameNameBindings(thisFrame.id)
                    : getFlatCodeSlotsInLabelStruct(thisFrame.labelSlotsDict[this.labelIndex].slotStructures, {[SlotType.media]: "<media>", [SlotType.string]: "<str>"});
                                    
                if(this.labelSlotsStructFlatIdentifiersArrayBeforeFocusLoss.length != newIdentifierNamesFlatArray.length){
                    // Condition 2 isn't met: we do nothing
                    return;
                }

                // Construct an order list of old/new identifier names, we omit strings and medias, and empty fields.
                // We will need to know where we are: depending on the location in the editor and the frame type, we might need to look in a scope or in the full code.
                let lookAndRenameInFrameId = 0; // assume by default we look everywhere in the editor
                let variableLookup: "generic" | "class" | null = "generic"; // indicates the type of identifier, variable or not (variable needs extra care when searching locations)
                let identifierType = this.$t("appMessage.thisVariable"); // will be updated for other types, variables is the most common, so we use it as default
                switch (frameType.type) {
                case AllFrameTypesIdentifier.varassign:
                case AllFrameTypesIdentifier.with:
                case AllFrameTypesIdentifier.for:               
                    // A variable assignment / for iterators / with name binding  change is scoped: inside a function definition, if not global*, 
                    // we only change inside that function definition;
                    // inside a frame container we can change anywhere (but not in a function definition if the variable isn't global* there);
                    // inside a class (direct parent) we can change anywhere but we check it follows "."
                    // (*) this rule is checked when find out the variable replacement locations
                    if(this.appStore.frameObjects[thisFrame.parentId].frameType.type == AllFrameTypesIdentifier.classdef){
                        variableLookup = "class";
                    }
                    const potentialFuncDefFrameAncestorId = getAncestorFrameOfTypeId(this.frameId, AllFrameTypesIdentifier.funcdef);
                    if (potentialFuncDefFrameAncestorId != undefined) {
                        lookAndRenameInFrameId = potentialFuncDefFrameAncestorId;
                    }
                    break;
                case AllFrameTypesIdentifier.funcdef:
                    // We need to see where we are in the function definition: if the change is made on the function name: we look everywhere, 
                    // if the change is made on the arguments, we only change inside the function.
                    variableLookup = null;
                    if(this.labelIndex > 0) {
                        lookAndRenameInFrameId = this.frameId;                       
                    }
                    else if(this.appStore.frameObjects[thisFrame.parentId].frameType.type == AllFrameTypesIdentifier.classdef){
                        // If the function name is part of a class, we'll look for uses preceded by a "."
                        variableLookup = "class";
                    }
                    identifierType = this.$t("appMessage.thisFunction");
                    break;
                case AllFrameTypesIdentifier.classdef:
                case AllFrameTypesIdentifier.import:
                    // Class or import module name binding change is everywhere
                    variableLookup = null;
                    identifierType = this.$t("appMessage.thisClass");
                    break;
                default: 
                    // Case where we look everywhere for variables:
                    // global
                    break;
                }

                const discardedEntries = ["<string>", "<media>", ""];
                this.renamableIdentifiersList = [];

                for(let i=0; i < newIdentifierNamesFlatArray.length; i++){
                    const newIdentifierName = newIdentifierNamesFlatArray[i];
                    const oldIdentifierName = this.labelSlotsStructFlatIdentifiersArrayBeforeFocusLoss[i];
                    if(oldIdentifierName != newIdentifierName && !discardedEntries.includes(newIdentifierName) && !discardedEntries.includes(this.labelSlotsStructFlatIdentifiersArrayBeforeFocusLoss[i])){
                        // Round check now inside the code to see where and if a change for this variable can happen.
                        const changeSlotInfos = await findSlotsWithIndentifierName(lookAndRenameInFrameId, variableLookup, oldIdentifierName);
                        if(changeSlotInfos.length > 0){
                            this.renamableIdentifiersList.push({oldIdentifierName, newIdentifierName, changeSlotInfos});
                        }
                    }
                }

                if(this.renamableIdentifiersList.length > 0){
                    // First we close any other popups that may have stayed open for other frames - we want only one popup to show at a time...
                    closeRenameIdentifierPopups(this.labelSlotsStructDivId);

                    // We construct the popup message and trigger its activation
                    this.renameIdentifierPopupMsg = `${this.$t("appMessage.renameIdentifiers", {thisIdentifierType: identifierType})}\n${this.renamableIdentifiersList.map((varsIndentifiersListChange) => `  ${(this.renamableIdentifiersList.length > 1) ? "• " : ""}"${varsIndentifiersListChange.oldIdentifierName}" ⇒ "${varsIndentifiersListChange.newIdentifierName}"`).join("\n")}`;
                    this.showRenameIdentifierPopup = true;
                    this.appStore.renameIdentifierPopupShownTimestamp = Date.now();
                }               
            }
        },

        renameIdentifiers(){
            // Performs the identifiers renaming based on the list of changes (renamableIdentifiersList) created before.
            // This actions is considered atomic, so we need to have undo/redo set up for it.
            if(this.showRenameIdentifierPopup){
                const stateBeforeChanges = cloneDeep(this.appStore.$state);

                this.renamableIdentifiersList.forEach((identifierChangeInfos) => {
                    identifierChangeInfos.changeSlotInfos.forEach((slotInfos) =>{
                        (retrieveSlotFromSlotInfos(slotInfos) as BaseSlot).code = identifierChangeInfos.newIdentifierName;
                    });
                });

                // Close the popup and reset the timestamp
                this.showRenameIdentifierPopup=false;
                this.appStore.renameIdentifierPopupShownTimestamp = 0;

                // Save state
                this.appStore.saveStateChanges(stateBeforeChanges);
            }
        },

        closeRenameIdentifierPopupIfNotActive(keepForLabelSlotsStructId: string){
            if(this.labelSlotsStructDivId != keepForLabelSlotsStructId){
                this.showRenameIdentifierPopup = false;
            }
        },
    },
});
</script>

<style lang="scss">
.#{$strype-classname-label-slot-struct} {
    outline: none;
    max-width: 100%;
    flex-wrap: wrap;
}

.label-slot-structure.prepend-self-only::before, .label-slot-structure.prepend-self-comma::before {
    color: rgb(2, 33, 168);
    font-weight: 600;
    margin-right: 4px;
    display: inline-block;
    border: 1px solid transparent; /* For alignment with following slots */
}

.label-slot-structure.prepend-self-only::before {
    content: "self";
}

.label-slot-structure.prepend-self-comma::before {
    content: "self,";
}

.popover:has(.#{$strype-classname-rename-identifier-popover}){
    max-width: none !important;
}

.#{$strype-classname-rename-identifier-popover} {
    max-width: none;
    white-space: pre-wrap;
}

.#{$strype-classname-rename-identifier-popover} .kb-shortcut {
    font-size: 0.7em;
}
</style>

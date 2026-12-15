<template>
    <div :id="peaComponentId" :class="{'pea-component': true, [scssVars.expandedPEAClassName]: isExpandedPEA, 'no-43-ratio-collapsed-PEA': !hasDefault43Ratio && !isExpandedPEA}" ref="peaComponent" @mousedown="handlePEAMouseDown">
        <div :id="controlsDivId" :class="{'pea-controls-div': true, 'expanded-PEA-controls': isExpandedPEA, 'pea-compact-tabs': compactTabHeaders}">           
            <div ref="controlsWidthProbe" class="pea-controls-width-probe"></div>
            <BTabs v-model:index="peaDisplayTabIndex" no-key-nav>
                <!-- v-show on a BTab doesn't hide its header, and removing it (v-if) would shift the other tabs' indexes, so
                     in the split layouts the graphics header is hidden by class instead (see .pea-hidden-tab) -->
                <BTab :button-id="graphicsTabId" :title-link-class="{'pea-display-tab': true, 'pea-hidden-tab': !isTabsLayout}" :title-link-attrs="{title: $t('PEA.Graphics')}">
                    <template #title>
                        <img :src="turtleImgURL" :alt="$t('PEA.Graphics')" class="pea-turtle-img" />
                        <span class="pea-tab-label">{{ $t('PEA.Graphics') }}</span>
                    </template>
                </BTab>
                <!-- In the split layouts, graphics and console are both always visible, so there's no separate
                     graphics tab: this (console) tab's header becomes a merged "Output" one showing both icons.
                     peaDisplayTabIndex is then never left on "graphics" (see setDisplayTab()).
                     When space is tight (see updateCompactTabHeaders()) only the icons are shown, so the labels
                     are in their own spans and the tooltip carries the name instead. -->
                <BTab :button-id="consoleTabId" title-link-class="pea-display-tab" :title-link-attrs="{title: $t(isTabsLayout ? 'PEA.console' : 'PEA.output')}">
                    <template #title>
                        <img v-if="!isTabsLayout" :src="turtleImgURL" :alt="$t('PEA.Graphics')" class="pea-turtle-img" />
                        {{ '\u2771\u23BD' }}
                        <span class="pea-tab-label">{{ $t(isTabsLayout ? 'PEA.console' : 'PEA.output') }}</span>
                    </template>
                </BTab>
                <!-- Files doesn't participate in the graphics/console split-vs-tabs layout at all (see
                     isFilesAreaShowing) -- it's always reachable as its own tab regardless of layout mode. -->
                <BTab :button-id="filesTabId" title-link-class="pea-display-tab" :title-link-attrs="{title: $t('PEA.fileSystem')}">
                    <template #title>
                        📁<span class="pea-tab-label">{{ $t('PEA.fileSystem') }}</span>
                    </template>
                </BTab>
            </BTabs>
            <!-- Takes all the free space between the tabs and the Run button. In the tests mode, it holds the overall outcome of the last test run:
                 a green "Pass" or red "Fail" pill, grey once the code has been edited since. When the slot is too narrow for the word, only the
                 tick or cross is shown, and the slot always has room for at least that (see the CSS for .pea-test-outcome-slot). -->
            <div :class="{'pea-test-outcome-slot': true, 'pea-test-outcome-slot-reserved': isRunButtonForTests, 'pea-test-outcome-passed': isRunButtonForTests && lastTestRunOutcome == 'passed' && !isLastTestRunStale, 'pea-test-outcome-failed': isRunButtonForTests && lastTestRunOutcome == 'failed' && !isLastTestRunStale, 'pea-test-outcome-stale': isRunButtonForTests && lastTestRunOutcome != 'not_run' && isLastTestRunStale}">
                <template v-if="isRunButtonForTests && lastTestRunOutcome != 'not_run'">
                    <!-- The icon comes first in the DOM (but is displayed last, see the CSS) so that it is the text that wraps out of view first -->
                    <span class="pea-test-outcome-icon" :title="$t(lastTestRunOutcome == 'passed' ? 'appMessage.testsPassed' : 'appMessage.testsFailed')">
                        <TestOutcomeIcon :passed="lastTestRunOutcome == 'passed'"/>
                    </span>
                    <span class="pea-test-outcome-text" :title="$t(lastTestRunOutcome == 'passed' ? 'appMessage.testsPassed' : 'appMessage.testsFailed')">{{ $t(lastTestRunOutcome == 'passed' ? 'appMessage.testPassBadge' : 'appMessage.testFailBadge') }}</span>
                </template>
            </div>
            <button id="runButton" ref="runButton" class="pea-controls-button" @click="runClicked" :title="$t((isPythonExecuting) ? 'PEA.stop' : (isRunButtonForTests ? 'appMessage.runTestsButton' : 'PEA.run')) + ' (Ctrl+Enter)'" :class="{highlighted: highlightPythonRunningState}" :disabled="!isPythonWorkerReady">
                <img v-if="!isPythonExecuting" :src="faviconURL" class="pea-play-img">
                <span v-else class="python-running">{{runCodeButtonIconText}}</span>
                <span>{{runCodeButtonLabel}}</span>
            </button>
        </div>
        <div :id="tabContentContainerDivId" :class="{'pea-tab-content-container': true, 'flex-padding': true, 'pea-43-ratio': hasDefault43Ratio, 'pea-files-showing': isFilesAreaShowing}">
            <!-- the SplitPanes is used in all layout configurations: for tabs, we only show 1 of the panes and disable moving the divider, and for stacked window it acts as normal -->
            <!-- the container div is only here because the new version of Splitpanes doesn't get the classes -->
            <div v-show="!isFilesAreaShowing" :class="{'strype-PEA-split-theme': true, 'with-expanded-PEA': isExpandedPEA, 'tabs-PEA': isTabsLayout}">
                <Splitpanes :horizontal="!isExpandedPEA" @resize="onSplitterPane1Resize">
                    <pane :id="graphicsSplitPaneId" key="1" v-show="isGraphicsAreaShowing" :size="(isTabsLayout) ? 100 : currentSplitterPane1Size" min-size="5">
                        <div :id="graphicsContainerDivId" @wheel.stop :class="{'pea-graphics-container': true, hidden: graphicsTemporaryHidden}" @contextmenu="handleContextMenu">
                            <canvas id="pythonGraphicsCanvas" ref="pythonGraphicsCanvas" @mousedown.stop="graphicsCanvasMouseDown" @mouseup.stop="graphicsCanvasMouseUp" @mousemove="graphicsCanvasMouseMove" @mouseleave="graphicsCanvasMouseExit"></canvas>
                            <!-- Sized to exactly cover the drawn world (see updateHoverCoordsDisplay()) so the label can sit in its corners -->
                            <div v-if="isGraphicsAreaShowing && !isPythonExecuting && mouseCoordsToShow" class="pea-hover-coords-bounds" :style="hoverCoordsBoundsStyle">
                                <span :class="{'pea-hover-coords': true, 'pea-hover-coords-top-right': hoverCoordsAtTopRight}">{{mouseCoordsToShow}}</span>
                            </div>
                        </div>
                    </pane>
                    <pane key="2" v-show="isConsoleAreaShowing" :size="(isTabsLayout) ? 100 : (100 - currentSplitterPane1Size)" min-size="5" style="position: relative;">
                    <div v-if="isConsoleAreaShowing" :class="{'console-copy-btn far fa-copy': true, 'flash-background': copyConsoleTextBtnClicked, hidden: !isTabContentHovered}"
                        @click="copyConsoleText" @animationend="copyConsoleTextBtnClicked=false"></div>
                    <textarea
                            :id="pythonConsoleId"
                            ref="pythonConsole"
                            class="pea-console"
                            @focus="onFocus()"
                            @change="onChange"
                            @wheel.stop
                            @keydown.self.stop="handleKeyEvent"
                            @keyup.self="handleKeyEvent"
                            @dragstart.prevent
                            @dragover.prevent
                            @drop.prevent
                            disabled
                            spellcheck="false"
                            @contextmenu="handleContextMenu"
                        ></textarea>
                    </pane>
                </Splitpanes>
            </div>
            <!-- Unmounts/remounts on every switch to/from the Files tab (v-if, not v-show), matching
                 how it always behaved as a frame-shortcuts-pane tab before it moved here: the pane's
                 own mounted() -> refresh() is what re-fetches "/local" from localFsCache.ts's cache. -->
            <FileSystemPane v-if="isFilesAreaShowing" class="pea-files-container" :projectLoadCount="projectLoadCount" />
            <div :class="{[scssVars.peaToggleLayoutButtonsContainerClassName]: true, hidden: (!isTabContentHovered || isPythonExecuting || isFilesAreaShowing)}">
                <div v-for="(layoutData, index) in PEALayoutsData" :key="'strype-PEA-Layout-'+index"
                    @click="togglePEALayout(layoutData.mode, true)" :title="$t('PEA.'+layoutData.iconName)">
                    <SVGIcon :name="layoutData.iconName" :customClass="{'pea-toggle-layout-button': true, 'pea-toggle-layout-button-selected': layoutData.mode === currentPEALayoutMode}"/>
                </div>
            </div>
        </div>
        <ContextMenu 
            :contextMenuItemsDef="frameContextMenuItems"
            :showContextMenu="showContextMenu"
            :showAt="showContextMenuAtCoordPos"
            :onOpened="handleContextMenuOpened"            
            :onClosed="handleContextMenuClosed"
        />
    </div>
</template>

<script lang="ts">
import { defineComponent } from "vue";
import { useStore } from "@/store/store";
import Parser from "@/parser/parser";
import { mapStores } from "pinia";
import { checkEditorCodeErrors, countEditorCodeErrors, CustomEventTypes, debounceComputeAddFrameCommandContainerSize, getEditorCodeErrorsHTMLElements, getFrameUID, getPEAComponentRefId, getPEAConsoleId, getPEAControlsDivId, getPEAGraphicsContainerDivId, getPEATabContentContainerDivId, hasNonRuntimeCodeError, setContextMenuEventClientXY, setPythonExecAreaLayoutButtonPos, setPythonExecutionAreaTabsContentMaxHeight } from "@/helpers/editor";
import { AllFrameTypesIdentifier, BaseSlot, CoordPosition, defaultEmptyStrypeLayoutDividerSettings, PythonExecRunningState, StrypeContextMenuItem, StrypePEALayoutData, StrypePEALayoutMode, TestOutcome } from "@/types/types";
import { WORLD_HEIGHT, WORLD_WIDTH } from "@/stryperuntime/image_and_collisions";
import SVGIcon from "@/components/SVGIcon.vue";
import TestOutcomeIcon from "@/components/TestOutcomeIcon.vue";
import { Splitpanes, Pane } from "splitpanes";
import { debounce, escape } from "lodash";
import scssVars from "@/assets/style/_export.module.scss";
import {getAvailableFilesFromLibrary, getLibraryName, getRawFileFromLibraries} from "@/helpers/libraryManager";
import { getDateTimeFormatted, isMacOSPlatform } from "@/helpers/common";
import { bufferToBase64 } from "@/helpers/media";
import turtleImgURL from "@/assets/images/turtle.png" ;
import { vueComponentsAPIHandler } from "@/helpers/vueComponentAPI";
import { BTab, BTabs } from "bootstrap-vue-next";
import * as Comlink from "comlink";
import {handleErrorTrace, setSInputConsole} from "@/helpers/execPythonCode";
import {isServiceWorkerChannelResponsive, PyodideErrorDetails, serviceWorkerReadyAndInControl, TestRunResult, TestRunResults} from "@/workers/shared_helpers";
import {SpriteHandle, SyncOrAsyncStrypePyodideWorkerRequest} from "@/stryperuntime/worker_bridge_type";
import {SoundManager} from "@/stryperuntime/sound_manager";
import {handleAsyncRequests, handleFileSyncRequests, handleSyncRequests} from "@/stryperuntime/main_bridge_handler";
import {callTrackingProxyPorts, getPythonClient, isPythonWorkerReady, renderer, serviceWorkerChannel, terminateAndRestartPyodide} from "@/stryperuntime/main_thread_python_handler";
import { TurtlePixiHandler } from "@/stryperuntime/turtle_pixi_handler";
import {closeAudioContext, createOrGetAudioContext} from "@/helpers/audioContext";
import {clearAllRuntimeErrors, clearAllTestOutcomes, computeFrameSnapshot} from "@/helpers/storeMethods";
import {listEntriesForWorker} from "@/helpers/localFsCache";
import {isCloudMountReadOnly} from "@/helpers/fileSystemTabIO";
import html2canvas from "html2canvas";
import FileSystemPane from "@/components/FileSystemTab/FileSystemPane.vue";

// Helper to keep indexed tabs (for maintenance if we add some tabs etc)
const enum PEATabIndexes {graphics, console, files}

// It is awkward to have complex non-reactive types as members of the PythonExecutionArea component, and since
// there is only ever one component, we can just have them as top-level members:
let domContext : CanvasRenderingContext2D | null = null;
let targetContext : OffscreenCanvasRenderingContext2D | null = null;
let targetCanvas : OffscreenCanvas | null = null;
// Incremented each time a run starts its redraw loop, so that the previous run's loop stops itself
// (otherwise each run leaves behind a requestAnimationFrame loop that runs forever):
let redrawLoopGeneration = 0;
let mostRecentClickedItems : SpriteHandle[] = []; // All the items under the mouse cursor at last click
let mostRecentClickDetails : { x: number, y: number, button: number, clickCount: number } | null = null; // x, y, button, click_count
let mostRecentMouseDetails : {x: number, y: number, buttonsPressed: boolean[]} = {x:0, y:0, buttonsPressed: [false, false, false]}; // X, Y, three button states
let pressedKeys : {[key: string]: boolean} = {};
let sendNextKey : ((s: string) => void) = () => {}; 
const keyMapping = new Map<string, string>([["ArrowUp", "up"], ["ArrowDown", "down"], ["ArrowLeft", "left"], ["ArrowRight", "right"], [" ", "space"]]);
let switchedToGraphicsTabAlreadyThisExecute = false;
let switchedToConsoleTabAlreadyThisExecute = false;
// True once the user's Python code has finished executing normally (no uncaught error, not
// stopped by the user) but we are still waiting for any still-playing sounds to finish, as if
// there were an invisible wait_for_all_sounds_to_finish() at the very end of the program. The
// run button still shows "Stop" during this time; clicking it goes through runClicked()'s
// "Running" case, which stops the sounds (resolving the wait below) and finalises the run.
let waitingForSoundsAfterNormalCompletion = false;

// Logged (temporarily -- see isServiceWorkerChannelResponsive() in shared_helpers.ts) so the
// "[SW channel check]"/"[Worker first sync read]"/"[Pyodide slot swap]" log lines can be matched
// up against which numbered Run click they belong to -- we're chasing a failure that has so far
// only ever been reported on the *second* execution since page load, never later ones, which
// points at something specific to run #2's worker (the spare pre-warmed at page load via
// maybeCreateSpareSlot() in main_thread_python_handler.ts) rather than a general "worker just
// got swapped in" issue that would equally affect run #3, #4, etc:
let runCount = 0;

// What to show in the console for a failed test (after its "FAILED ..." line): only the lines pytest prefixes
// with "E", i.e. what went wrong ("E       AssertionError: assert 5 == 8", "E        +  where 5 = ..."), without
// the excerpt of the test's code that comes before them, or the closing line giving the file and line number
// (e.g. "../strype_tests/test_strype_user_tests.py:13: AssertionError"): those are about a Python file the user
// never sees, and the frame at fault is highlighted instead. If there are no such lines (e.g. for some failures
// that aren't an exception), we fall back to the whole text bar that closing line.
function failureDetailsToShow(message: string): string {
    const errorLines = message.split("\n").filter((line) => /^E(\s|$)/.test(line));
    return (errorLines.length > 0) ? errorLines.join("\n") : message.replace(/\n*[^\n]*\.py:\d+: [^\n]*\s*$/, "");
}

let soundManager : SoundManager | null = null; // Can't initialise this here as we need permissions for audio context
const turtleCanvas = new OffscreenCanvas(800, 600);
function makePixiHandler() : TurtlePixiHandler | null {
    try {
        return new TurtlePixiHandler(turtleCanvas);
    }
    catch (err) {
        console.error("PixiJS failed to initialise for turtle graphics", err);
        return null;
    }
}
const turtlePixiHandler : TurtlePixiHandler | null = makePixiHandler();
let turtleDirty = false;
turtlePixiHandler?.setCanvasSize(800, 600);
turtlePixiHandler?.setPixiSize(800, 600);

// We draw our actual graphics canvas (for strype.graphics) at the size it is on the page,
// given the 4:3 aspect ratio.  But we also have a logical size that is constant, which is 800x600.
// This means that if you draw an image say 400x300 pixels it will always take up a quarter of the canvas
// (well, a half of the canvas in each dimension) no matter what size the user's window is or whether they've
// expanded the canvas
const graphicsCanvasLogicalWidth = WORLD_WIDTH;
const graphicsCanvasLogicalHeight = WORLD_HEIGHT;

// Load say font:
const myFont = new FontFace(
    "Klee One",
    `url(${import.meta.env.BASE_URL}fonts/klee-one-v12-latin-regular.woff2)`
);

myFont.load().then((font) => {
    document.fonts.add(font);
});


async function getAssetFileFromLibrary(fullLibraryAddress: string, fileName: string) {
    // First, try filename as-is:
    const asIs = await getRawFileFromLibraries([fullLibraryAddress], fileName);
    if (asIs) {
        return asIs;
    }
    // If that doesn't exist, try within the assets directory:
    return  await getRawFileFromLibraries([fullLibraryAddress], "assets/" + fileName);
}

export default defineComponent({
    name: "PythonExecutionArea",

    components: {
        Splitpanes,
        Pane,
        SVGIcon,
        TestOutcomeIcon,
        BTabs, BTab,
        FileSystemPane,
    },

    props:{
        hasDefault43Ratio: Boolean,
    },

    // #v-ifdef STRYPE_PLATFORM == VITE_STANDARD_PYTHON_MODE
    created() {
        // Expose this component that other components might need.
        // Vue 3 has deprecated direct access to components.
        // (we don't set it in setup() because we want to have this accessible, and the component created!)
        vueComponentsAPIHandler.peaComponentAPI = {
            togglePEALayout: this.togglePEALayout,
            clear: this.clear,
            getIsConsoleAreaShowing: () => this.isConsoleAreaShowing,
            getIsGraphicsAreaShowing: () => this.isGraphicsAreaShowing,
            focusClickRunButton: () => {
                (this.$refs.runButton as HTMLButtonElement).focus();
                (this.$refs.runButton as HTMLButtonElement).click();
            },
            blurRunButton: () => {
                (this.$refs.runButton as HTMLButtonElement).blur();
            },
            downloadWAV: this.downloadWAV,
            overrideGraphics: this.overrideGraphics,
            redrawCanvas: this.redrawCanvas,
            copyConsoleText: this.copyConsoleText,            
        };

        // Expose the Components API handler object on window for Strype.graphics and Strype.sounds 
        // to access it, and get access to the PEA component's methods.
        // TODO : remove that when we merge the Vue 3 change with Pyodide as we won't need it.
        (window as any).vuePEAComponentAPIHandler = vueComponentsAPIHandler.peaComponentAPI;
    },
    // #v-endif

    data: function() {
        return {
            scssVars, // just to be able to use in template
            turtleImgURL, // same
            isExpandedPEA: false,
            compactTabHeaders: false, // flag to indicate the tab headers show only their icons, because there isn't room for the labels
            isTabsLayout: true, // flag to indicate the PEA's layout - tabs by default
            graphicsTemporaryHidden: false, //flag to use when we need to temporary hide the graphics for UI reasons (like before a layout of the PEA is performed, so we can compute things right)
            graphicsImported: "none" as "turtle" | "strype" | "matplotlib" | "none", // by default, graphics isn't imported - this flag is updated when we detect the import (see event registration in mounted())
            peaDisplayTabIndex: PEATabIndexes.console, // (see mounted() for details) - flag of the tab index, used equally as a flag to indicate if we are on one or other tab
            isTabContentHovered: false,
            scaleToFit: 1,
            libraries: [] as string[],
            PEALayoutsData: [
                {iconName: "PEA-layout-tabs-collapsed", mode: StrypePEALayoutMode.tabsCollapsed},
                {iconName: "PEA-layout-tabs-expanded", mode: StrypePEALayoutMode.tabsExpanded},
                {iconName: "PEA-layout-split-collapsed", mode: StrypePEALayoutMode.splitCollapsed},
                {iconName: "PEA-layout-split-expanded", mode: StrypePEALayoutMode.splitExpanded},
            ] as StrypePEALayoutData[],
            highlightPythonRunningState: false, // a flag used to trigger a CSS highlight of the PEA running state
            // Flag used to trigger the context menu opening
            showContextMenu: false,
            // Prepare an empty version of the menu: it will be updated as required in handleClick()
            frameContextMenuItems: [] as StrypeContextMenuItem[],
            showContextMenuAtCoordPos: {x: 0, y: 0} as CoordPosition,
            mouseCoordsToShow: undefined as string | undefined,
            // Where the hover coordinates label is drawn: a box covering the drawn world, and whether
            // the label is in its top-right corner (it normally sits bottom-left, but moves out of the
            // way when the mouse is in the bottom-left region so it's never under the cursor):
            hoverCoordsBoundsStyle: {} as {[prop: string]: string},
            hoverCoordsAtTopRight: false,
            copyConsoleTextBtnClicked: false, // flag used for UI
            graphicsOverride: null as {background: OffscreenCanvas | HTMLImageElement, imageToShowCentered: OffscreenCanvas | HTMLImageElement} | null,
            // Bumped when a project is loaded (see clear()), so a showing File system tab lists the new project's files
            projectLoadCount: 0,
        };
    },

    setup() {
        return { isPythonWorkerReady }; // Make property known to Vue for use in template
    },
    
    mounted(){
        this.$nextTick(() => {
            // The default index of the PEA tab (graphics/console) we want to show.
            // The value set in the data by default is not "meaningful", because for
            // some reason with the BTabs internals, the index is set back to -1, then 0.
            // So we give our wanted default index immediatly here so in the end the UI
            // looks like initially having the right tab opened.
            this.peaDisplayTabIndex = PEATabIndexes.console;
        });
    
        // Just to prevent any inconsistency with a uncompatible state, set a state value here and we'll know we won't get in some error
        useStore().pythonExecRunningState = PythonExecRunningState.NotRunning;
        
        // Register an event listener on the tab content container on hover (in/out) to handle some styling
        (document.getElementById(getPEATabContentContainerDivId()))?.addEventListener("mouseenter", () => this.isTabContentHovered = true);
        (document.getElementById(getPEATabContentContainerDivId()))?.addEventListener("mouseleave", () => this.isTabContentHovered = false);

        // Register an event listener on "running highlight notification" request
        document.addEventListener(CustomEventTypes.highlightPythonRunningState, this.doHighlightPythonRunningState);

        // Have to use nextTick because Bootstrap won't have created the actual HTML parts until then:
        this.$nextTick(() => document.querySelectorAll("#" + getPEAControlsDivId() + " .nav-item a").forEach((el) => {
            // When a tab header is clicked, lose focus, because we want focus back to the editor:
            el.addEventListener("click", (e) => {
                (el as HTMLElement).blur();
            });
        }));

        const pythonConsole = document.getElementById(getPEAConsoleId());
        const tabContentContainerDiv = document.getElementById(getPEATabContentContainerDivId());
        const graphicsSplitPaneDiv = document.getElementById(this.graphicsSplitPaneId);

        if(pythonConsole != undefined && tabContentContainerDiv != undefined && graphicsSplitPaneDiv != undefined){
            // Register an event listener on the textarea for the request focus event
            pythonConsole.addEventListener(CustomEventTypes.pythonConsoleRequestFocus, this.handleConsoleFocusRequest);

            // Register an event listener on the textarea for handling post-input
            pythonConsole.addEventListener(CustomEventTypes.pythonConsoleAfterInput, this.handlePostInputConsole);

            // Register an event listener on this component for the notification of the turtle library import usage
            (this.$refs.peaComponent as HTMLDivElement).addEventListener(CustomEventTypes.notifyGraphicsUsage, (event) => {
                this.graphicsImported = (event as CustomEvent<"turtle" | "strype" | "matplotlib" | "none">).detail;
                this.redrawImportMessage();
            });
            
            // Register an observer when the tab content dimension changes: we need to reflect this on the canvas scaling (cf. above)
            // DO NOT use ResizeObserver to do so: it gets messy with the events loop ("ResizeObserver loop completed with undelivered notifications.")
            const debouncePEASizeChangedCallback = debounce((onlyResizePEA?: boolean) => {
                // If Strype is shown in its default view (PEA has 4:3 ratio, we need to update the splitter so the PEA stay visible)
                let waitSplitterToAdaptTimeout = 0;
                if(this.hasDefault43Ratio && !onlyResizePEA) {
                    waitSplitterToAdaptTimeout = 200;
                    this.$emit(CustomEventTypes.pythonExecAreaMounted);
                }

                setTimeout(() => {                
                    setTimeout(() => {
                        if(!onlyResizePEA){
                            debounceComputeAddFrameCommandContainerSize(this.isExpandedPEA);
                        }
                        setPythonExecAreaLayoutButtonPos();
                        this.redrawImportMessage();
                    }, 100);
                }, waitSplitterToAdaptTimeout);
            }, 100);
            
            tabContentContainerDiv.addEventListener(CustomEventTypes.pythonExecAreaSizeChanged, ((event) => debouncePEASizeChangedCallback((event as CustomEvent<boolean|undefined>).detail)));
        }

        // Hide the tab labels (keeping the icons) whenever the full headers would wrap. The room for them changes
        // with the width of the area (observed here), and with what else is in the header (see the watcher of
        // tabHeadersSpaceDependencies) or the font used:
        // We observe a zero-height probe as wide as the controls area, rather than the area itself, because
        // changing the headers changes the area's height, which would give a "ResizeObserver loop" error.
        // This all runs before the browser paints (observer callback, then Vue's microtask updates), so the
        // user never sees the wrapped intermediate state.
        const widthProbe = this.$refs.controlsWidthProbe as HTMLElement | undefined;
        if (widthProbe) {
            new ResizeObserver(() => this.updateCompactTabHeaders()).observe(widthProbe);
        }
        document.fonts.ready.then(() => this.updateCompactTabHeaders());

        // Setup Canvas:
        const domCanvas = this.$refs.pythonGraphicsCanvas as HTMLCanvasElement;
        domContext = domCanvas.getContext("2d", {alpha: true}) as CanvasRenderingContext2D | null;
        // Need to resize off-screen canvas to match, if the on-screen canvas changes size: 
        let adjustCanvasSize = () => {
            // This confused me at first: the <canvas> has a width and height property.  These are initially set
            // to 300 and 150 if you don't specify them.  They stay at these defaults even if the HTML <canvas> element
            // changes its on-screen size, but it will then scale up the displayed image from 300 x 150 to whatever its
            // in-page size is.  Which looks horrible if the sizes are different.  So we need to explicitly set the <canvas>
            // width and height to be the on-page width and height to avoid this:
            const realWidth = domCanvas.getBoundingClientRect().width;
            const realHeight = domCanvas.getBoundingClientRect().height;
            // Sometimes it can be zero while adjusting size of cheat sheet;
            // don't set that on the canvas.  The real value will follow soon after.
            if (realWidth > 0 && realHeight > 0) {
                domCanvas.width = realWidth;
                domCanvas.height = realHeight;
            }
            // It's possible for the on-screen canvas to be the wrong aspect ratio, which we do not prevent.
            // But we make the off-screen canvas the right aspect ratio:
            const maxHeight = Math.min(realHeight, (3 / 4) * realWidth);
            const maxWidth = (4 / 3) * maxHeight;
            targetCanvas = new OffscreenCanvas(maxWidth, maxHeight);
            targetContext = targetCanvas?.getContext("2d", {alpha: true}) as OffscreenCanvasRenderingContext2D;
            this.$nextTick(() => {
                this.redrawCanvas();
                this.redrawImportMessage();
            });
        };
        // Listen to size changes, and call now:
        new ResizeObserver(adjustCanvasSize).observe(domCanvas);
        adjustCanvasSize();
        // Once everything is ready, we can notify the application (via events) that the PEA is ready
        // Note that because of all the timeouts used throught the rendering we give ourselves some lease time.
        setTimeout(() => {
            this.$emit(CustomEventTypes.pythonExecAreaMounted);
        }, 500);
    },

    computed:{
        ...mapStores(useStore),

        faviconURL(): string {
            // We use a computed library to reference the favicon.png to avoid Vite getting confused with paths.
            return "favicon.png";
        },

        peaComponentId(): string {
            return getPEAComponentRefId();
        },

        controlsDivId(): string {
            return getPEAControlsDivId();
        },

        graphicsTabId(): string {
            return "graphicsPEATab";
        },

        consoleTabId(): string {
            return "consolePEATab";
        },

        filesTabId(): string {
            return "filesPEATab";
        },

        tabContentContainerDivId(): string {
            return getPEATabContentContainerDivId();
        },

        graphicsContainerDivId(): string {
            return getPEAGraphicsContainerDivId();
        },

        graphicsSplitPaneId(): string {
            return "peaGraphicsSplitPane";
        },

        pythonConsoleId(): string {
            return getPEAConsoleId();
        },

        // Files is reachable regardless of the graphics/console split-vs-tabs layout mode (isTabsLayout) --
        // selecting it overrides whatever that mode would otherwise show, via the !isFilesAreaShowing
        // checks in isConsoleAreaShowing/isGraphicsAreaShowing below.
        isFilesAreaShowing(): boolean {
            return this.peaDisplayTabIndex == PEATabIndexes.files;
        },

        isConsoleAreaShowing(): boolean {
            return !this.isFilesAreaShowing && (!this.isTabsLayout || (this.isTabsLayout && this.peaDisplayTabIndex == PEATabIndexes.console));
        },

        isGraphicsAreaShowing(): boolean {
            return !this.isFilesAreaShowing && (!this.isTabsLayout || (this.isTabsLayout && this.peaDisplayTabIndex == PEATabIndexes.graphics));
        },

        isPythonExecuting(): boolean {
            return useStore().pythonExecRunningState != PythonExecRunningState.NotRunning;
        },

        testRunRequestId(): number {
            return this.appStore.testRunRequestId;
        },

        currentSplitterPane1Size(): number {
            // The current size (in %) of the splitter's pane 1, we keep this as a variable not directly affected to the splitter's 
            // pane size to maintain visual aspects when layout switches (the actual size may be explicitly changed to 0 or 100
            // depending on the layout mode).
            return (this.appStore.peaSplitViewSplitterPane1Size != undefined && this.appStore.peaLayoutMode != undefined && this.appStore.peaSplitViewSplitterPane1Size[this.appStore.peaLayoutMode] != undefined)
                ? this.appStore.peaSplitViewSplitterPane1Size[this.appStore.peaLayoutMode] as number
                : parseFloat(scssVars.peaSplitViewSplitterPane1SizePercentValue);
        },

        runCodeButtonIconText(): string {
            switch (useStore().pythonExecRunningState) {
            case PythonExecRunningState.Running:
                return "◼";
            case PythonExecRunningState.RunningAwaitingStop:
                return "";
            default: return "";
            }
        },
        
        // While the editor is showing the testing code (rather than the main code), the Run button runs the tests
        isRunButtonForTests(): boolean {
            return this.appStore.mainSectionShowsTests;
        },

        lastTestRunOutcome(): TestOutcome {
            return this.appStore.lastTestRunOutcome;
        },

        // The outcome of the last test run is out of date once the editor has been changed since
        isLastTestRunStale(): boolean {
            return this.appStore.editorLastModificationAt > this.appStore.lastTestRunAt;
        },

        // Everything, other than the width of the area, which changes the room there is for the tab headers
        // (the Run button's label, the space kept for the test outcome, and the headers themselves):
        tabHeadersSpaceDependencies(): string {
            return [this.runCodeButtonLabel, this.isRunButtonForTests, this.isTabsLayout, this.$i18n.locale].join("|");
        },

        runCodeButtonLabel(): string {
            if (!isPythonWorkerReady.value) {
                return " " + this.$t("PEA.loading");
            }
            switch (useStore().pythonExecRunningState) {
            case PythonExecRunningState.NotRunning:
                return " " + this.$t(this.isRunButtonForTests ? "appMessage.runTestsButton" : "PEA.run");
            case PythonExecRunningState.Running:
                return " " + this.$t("PEA.stop");
            case PythonExecRunningState.RunningAwaitingStop:
                return this.$t("PEA.stopping");
            default: return "";
            }
        },

        currentPEALayoutMode() : StrypePEALayoutMode | undefined {
            return this.appStore.peaLayoutMode ?? StrypePEALayoutMode.tabsCollapsed;
        },
    },

    watch: {
        tabHeadersSpaceDependencies() {
            // Waits for the Run button and the tab headers to have been updated:
            this.$nextTick(() => this.updateCompactTabHeaders());
        },

        peaDisplayTabIndex(){
            // When we change tab, we also check the position of the expand/collapse button
            setPythonExecAreaLayoutButtonPos();
        },
        isTabsLayout(){
            // The split layouts have no graphics tab (see setDisplayTab()), so move off it:
            this.setDisplayTab(this.peaDisplayTabIndex);
        },
        isPythonExecuting(nowExecuting: boolean){
            // Once execution (including any trailing sounds -- see waitingForSoundsAfterNormalCompletion)
            // has fully finished, close the shared AudioContext rather than leaving it running
            // indefinitely: it will be recreated on the next run/gesture that needs it (see
            // createOrGetAudioContext() call sites). This bounds how long a context stays alive
            // during a session that may otherwise run for hours between executions.
            if (!nowExecuting) {
                closeAudioContext();
            }
        },

        testRunRequestId(){
            // Triggered by the Run button while the Testing section is showing (see runClicked()), via appStore.requestTestRun().
            this.execTestsCode();
        },
    },

    methods: {
        
        handlePEAMouseDown() {
            // Force the Strype menu to close in case it was opened
            (vueComponentsAPIHandler.menuComponentAPI)?.toggleMenuOnOff(null);
        },

        onSplitterPane1Resize(event: any) {
            // Only update the panel size when we are in stacked layout
            if(!this.isTabsLayout){
                // Save the PEA splitter's pane 1 size with the project (it will update currentSplitterPane1Size by reactivity)
                if(this.appStore.peaSplitViewSplitterPane1Size != undefined){
                    this.appStore.peaSplitViewSplitterPane1Size[this.appStore.peaLayoutMode??StrypePEALayoutMode.tabsCollapsed] = event.panes[0].size;
                }
                else {
                    // The tricky case of when the state property has never been set
                    this.appStore.peaSplitViewSplitterPane1Size = {...defaultEmptyStrypeLayoutDividerSettings, [this.appStore.peaLayoutMode??StrypePEALayoutMode.tabsCollapsed]: event.panes[0].size};
                }
            }

            // A change of divider position triggers a modification notification
            this.appStore.isEditorContentModified = true;
            this.appStore.editorLastModificationAt = Date.now();

            // Notify a resize of the PEA happened
            document.getElementById(getPEATabContentContainerDivId())?.dispatchEvent(new CustomEvent(CustomEventTypes.pythonExecAreaSizeChanged));
        },
        
        // All changes to peaDisplayTabIndex to a graphics/console tab should go through here (or be
        // console/files, which are always valid). In the split layouts, graphics and console are shown
        // together under the single "Output" header (the console tab), so "graphics" maps to that:
        // otherwise the index would point at the hidden graphics tab and no header would look selected.
        setDisplayTab(tabIndex: PEATabIndexes) {
            this.peaDisplayTabIndex = (!this.isTabsLayout && tabIndex == PEATabIndexes.graphics) ? PEATabIndexes.console : tabIndex;
        },

        switchToGraphicsTab(condition: "always" | "ifFirstCallDuringExecute") {
            if (condition == "always" || !switchedToGraphicsTabAlreadyThisExecute) {
                this.setDisplayTab(PEATabIndexes.graphics);
                switchedToGraphicsTabAlreadyThisExecute = true;
            }
        },

        switchToConsoleTab(condition: "always" | "ifFirstCallDuringExecute") {
            if (condition == "always" || (!switchedToGraphicsTabAlreadyThisExecute && !switchedToConsoleTabAlreadyThisExecute)) {
                this.peaDisplayTabIndex = PEATabIndexes.console;
                switchedToConsoleTabAlreadyThisExecute = true;
            }
        },

        runClicked() {
            // The Python code execution has a 3-ways states:
            // - not running when nothing happens, click will trigger "running"
            // - running when some code is running, click will trigger "running awaiting stop"
            // - running awaiting stop will do nothing
            switch (useStore().pythonExecRunningState) {
            case PythonExecRunningState.NotRunning:
                if (this.isRunButtonForTests) {
                    // Showing the testing code: run the tests instead of the program (execTestsCode()
                    // sets the running state itself, so Stop behaves as for a normal run):
                    useStore().requestTestRun();
                    return;
                }
                useStore().pythonExecRunningState = PythonExecRunningState.Running;
                runCount += 1;
                console.info(`[Run click ${new Date().toISOString()}] run #${runCount} this page session`);
                try {
                    useStore().enqueueAnalyticsEvent("run", computeFrameSnapshot());
                    useStore().flushAnalyticsQueue("critical");
                }
                catch (e) {
                    console.error("Analytics error", e);
                }
                soundManager?.stopAllSounds();
                // Important to call this when responding to a click, because browser won't allow
                // sound to start unless we create it in direct response to a user action:
                createOrGetAudioContext();
                soundManager = new SoundManager(this);
                // Note that any old SoundManager will then have its sounds garbage-collected
                this.execPythonCode();
                return;
            case PythonExecRunningState.Running:
                soundManager?.stopAllSounds();
                // If we're only here waiting for sounds to finish after the code itself already
                // completed normally, Pyodide has already been restarted (see execPythonCode())
                // and there is nothing left to interrupt:
                if (!waitingForSoundsAfterNormalCompletion) {
                    void terminateAndRestartPyodide();
                }
                waitingForSoundsAfterNormalCompletion = false;
                useStore().pythonExecRunningState = PythonExecRunningState.NotRunning;
                return;
            case PythonExecRunningState.RunningAwaitingStop:
                // Else, nothing more we can do at the moment, just waiting for Skulpt to see it
                return;
            }
        },

        redrawImportMessage() {
            const domCanvas = this.$refs.pythonGraphicsCanvas as HTMLCanvasElement;
            const ctx = domCanvas?.getContext("2d");
            if (!ctx) {
                return;
            }
            if (this.graphicsImported == "none") {
                ctx.clearRect(0, 0, domCanvas.width, domCanvas.height);
                ctx.font = "15px sans-serif";
                ctx.fillStyle = "white";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";

                // Calculate center position
                const x = domCanvas.width / 2;
                const y = domCanvas.height / 2;

                // Draw text
                ctx.fillText(this.$t("PEA.importTurtleOrGraphics"), x, y);
            }
        },
        
        execPythonCode() {
            const pythonConsole = this.$refs.pythonConsole as HTMLTextAreaElement;
            pythonConsole.value = "";
            setPythonExecAreaLayoutButtonPos();
            
            // Make sure the text area is disabled when we run the code
            pythonConsole.disabled = true;
            // Clear all runtime errors
            this.appStore.wasLastRuntimeErrorFrameId = undefined;
            clearAllRuntimeErrors();

            // Make sure there is no document selection for our editor
            this.appStore.setSlotTextCursors(undefined, undefined);
            
            // Blur run button so space bar doesn't retrigger it:
            (this.$refs.runButton as HTMLButtonElement).blur();
                
            // Before doing anything, we make sure there are no errors found in the code
            // We DELAY the action to make sure every other UI actions has been done, notably the error checking from LabelSlotsStructure.
            setTimeout(async () => {
                // In case the error happens in the current frame (empty body) we have to give the UI time to update to be able to notify changes
                if(hasNonRuntimeCodeError()) {
                    this.$nextTick().then(() => {
                        this.reachFirstError();   
                        // If we have an error, the code didn't actually run so we need to reflect this properly in the running state
                        useStore().pythonExecRunningState = PythonExecRunningState.NotRunning;            
                    }); 
                    return;
                }

                const parser = new Parser();
                const userCode = parser.getFullCode();
                // Clear the graphics area:
                if (targetCanvas != null) {
                    targetContext?.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
                }
                switchedToGraphicsTabAlreadyThisExecute = false;
                switchedToConsoleTabAlreadyThisExecute = false;
                renderer.resetDirty();
                // Clearing the off-screen canvas above does not change what the user sees, and the new run's
                // "clear" (which arrives from the worker shortly after the run starts) doesn't trigger a redraw.
                // So unless something in this run changes a sprite, the previous run's picture would stay on
                // screen (e.g. an Actor which has since been deleted from the code).  So we drop the previous
                // run's sprites ourselves and repaint now:
                renderer.clear();
                this.redrawCanvas();
                
                // Clear input:
                mostRecentClickedItems = [];
                mostRecentClickDetails = null;
                mostRecentMouseDetails = {x: 0, y: 0, buttonsPressed: [false, false, false]};
                pressedKeys = {};
                sendNextKey = () => {};
                window.addEventListener("keydown", this.graphicsCanvasKeyDown);
                window.addEventListener("keyup", this.graphicsCanvasKeyUp);
                // Start the redraw loop:
                // eslint-disable-next-line @typescript-eslint/no-this-alias
                const t = this;
                const myGeneration = ++redrawLoopGeneration;
                function redraw() {
                    t.redrawCanvasIfNeeded();
                    if (myGeneration == redrawLoopGeneration && useStore().pythonExecRunningState != PythonExecRunningState.RunningAwaitingStop) {
                        requestAnimationFrame(redraw);
                    }
                }
                requestAnimationFrame(redraw);
                
                this.libraries = parser.getLibraries();
                const micropipLibraries : string[] = [];
                const userLibraries = {} as {[url: string] : Record<string, string>};
                for (const lib of this.libraries) {
                    if (lib.startsWith("micropip:")) {
                        micropipLibraries.push(lib.slice("micropip:".length));
                    }
                    else {
                        const files = await getAvailableFilesFromLibrary(lib);
                        if (files != null) {
                            const paths : Record<string, string> = {};
                            for (let file of files) {
                                paths[file] = lib + files;
                            }
                            userLibraries[lib] = Object.fromEntries(files.map((v) => [v, v]));
                        }
                    }
                }

                setSInputConsole(pythonConsole);
                
                // getPythonClient() can change value if restarted so important we take one
                // const reference to it for the duration of a Python run:
                const client = getPythonClient();
                if (client == null) {
                    // Shouldn't normally happen (the Run button is disabled while
                    // isPythonWorkerReady is false), but if it does, don't leave the
                    // button stuck showing "Stop" with nothing actually running:
                    useStore().pythonExecRunningState = PythonExecRunningState.NotRunning;
                    return;
                }

                // The run depends on the sync-message service worker channel throughout (input(),
                // cloud file I/O, output catch-up), but nothing normally confirms it's actually
                // being intercepted before we commit to running -- a controller can be present yet
                // not truly answering (Safari is known to silently lose a backgrounded tab's service
                // worker), in which case the run would only fail ~5s in, deep inside the worker.
                // Check fast, and if it's not responding try to get the service worker to reclaim
                // us before proceeding; if that doesn't help either, we still go ahead -- the
                // .then()/.catch() below will reset the Run button cleanly rather than leaving it
                // stuck, so this is a best-effort speed-up, not a hard gate:
                if (!(await isServiceWorkerChannelResponsive(serviceWorkerChannel.baseUrl))) {
                    console.error("Service worker sync channel not responding; attempting to reclaim control before running");
                    const registration = await navigator.serviceWorker.getRegistration();
                    await registration?.update();
                    // Logged (temporarily -- see isServiceWorkerChannelResponsive() in
                    // shared_helpers.ts) so we can tell whether the reclaim actually got a
                    // controllerchange back, or just fell through the 1.5s timeout unanswered:
                    const reclaimedViaControllerChange = await new Promise<boolean>((resolve) => {
                        const timeout = setTimeout(() => resolve(false), 1500);
                        navigator.serviceWorker.addEventListener("controllerchange", () => {
                            clearTimeout(timeout);
                            resolve(true);
                        }, {once: true});
                        registration?.active?.postMessage("claim");
                    });
                    const respondingAfterReclaim = await isServiceWorkerChannelResponsive(serviceWorkerChannel.baseUrl);
                    console.info(`Service worker reclaim attempt: ${reclaimedViaControllerChange ? "got controllerchange" : "timed out waiting for controllerchange"}; channel now responsive=${respondingAfterReclaim}`);
                }

                const syncBridgePromise = handleSyncRequests(renderer, soundManager as SoundManager, turtlePixiHandler, {
                    getPressedKeys: () => pressedKeys,
                    waitForNextKey: () => {
                        return new Promise<string>((resolve) => {
                            sendNextKey = resolve;
                        });
                    },
                    loadLibraryAsset: this.loadLibraryAsset,
                    switchToGraphicsTab: this.switchToGraphicsTab,
                    markTurtleDirty: () => {
                        this.switchToGraphicsTab("ifFirstCallDuringExecute");
                        turtleDirty = true;
                    },
                    getMouseDetails: this.getMouseDetails,
                    consumeLastClickedItems: this.consumeLastClickedItems,
                    consumeLastClickDetails: this.consumeLastClickDetails,
                });
                
                const asyncBridge = handleAsyncRequests(renderer, soundManager as SoundManager, (output: string | null, containsInputPrompt: boolean) => {
                    if (output == null) {
                        // Clear console (but no need to switch for this):
                        pythonConsole.value = "";
                    }
                    else {
                        // We want to append, then only scroll if they were already near the bottom:
                        const wasNearBottom = pythonConsole.scrollHeight - pythonConsole.scrollTop - pythonConsole.clientHeight < 10; // px tolerance

                        pythonConsole.value += output;

                        if (wasNearBottom) {
                            pythonConsole.scrollTop = pythonConsole.scrollHeight;
                        }
                        useStore().trackOutputChars(output.length);
                        this.switchToConsoleTab(containsInputPrompt ? "always" : "ifFirstCallDuringExecute");
                    }
                });
                
                // Apparently we can use a promise as a queue to ensure we process the requests in order,
                // and not try to service another while one is still going (especially sync ones which may yield,
                // and risk having an async processed in the mean time).
                let requestQueue = Promise.resolve();
                function serialize(fn: () => void | Promise<void>) {
                    requestQueue = requestQueue.then(() => fn()).catch((err) => {
                        console.error("Error in serialized function:", err);
                    });
                }

                // The active worker's "/local" is only refreshed from localFsCache when a worker is
                // swapped in (see terminateAndRestartPyodide()), which happens after a run/stop, not
                // before one -- so a file uploaded via the File system tab since the last swap would
                // otherwise be invisible to this run. Push the cache into the current worker first;
                // this is cheap and idempotent when nothing has changed.
                await client.workerProxy.restoreLocalFs(listEntriesForWorker());

                (callTrackingProxyPorts(client, () => client.call(
                    client.workerProxy.executePython,
                    userCode,
                    micropipLibraries,
                    userLibraries,
                    typeof(this.appStore.strypeProjectLocation) === "string",
                    isCloudMountReadOnly(),
                    Comlink.proxy((asreq : SyncOrAsyncStrypePyodideWorkerRequest) => serialize(() => {
                        if (asreq.kind == "async") {
                            asyncBridge(asreq.request);
                        }
                        else {
                            const req = asreq.request;
                            const resp = syncBridgePromise(req);
                            if (req.request != resp.request) {
                                console.error(`Internal error: request ${req.request} did not match the response ${resp.request}`);
                            }
                            resp.response.then(async (r: any) => {
                                await serviceWorkerReadyAndInControl();
                                try {
                                    await client.writeMessage({request: resp.request, response: r});
                                }
                                catch (e) {
                                    console.error(e);
                                }
                            }).catch(async (err) => {
                                await serviceWorkerReadyAndInControl();
                                try {
                                    await client.writeMessage({request: resp.request, error: err.toString()});
                                }
                                catch (e) {
                                    console.error(e);
                                }
                            });
                        }
                    }))
                )) as Promise<PyodideErrorDetails | null>).then((possibleError) => {
                    // If the user clicked Stop, runClicked() (below) has already set this to NotRunning
                    // *before* this callback fires (natural completion is the only other path, and that
                    // only sets NotRunning just below, i.e. after we've had a chance to check it here).
                    // Stopping deliberately interrupts the worker (see terminateAndRestartPyodide()),
                    // which surfaces to the running Python code as a genuine (if synthetic) exception --
                    // we don't want to show that to the user as if it were a real runtime error:
                    const wasStoppedByUser = useStore().pythonExecRunningState === PythonExecRunningState.NotRunning;
                    if (possibleError != null && !wasStoppedByUser) {
                        handleErrorTrace(possibleError.text, possibleError.traceback, (hadError) => {
                            if (hadError) {
                                this.switchToConsoleTab("always");
                            }
                        }, parser.getFramePositionMap());
                    }
                    setPythonExecAreaLayoutButtonPos();
                    // A runtime error may happen whenever the user code failed, therefore we should check if an error
                    // when Skulpt indicates the code execution has finished.
                    this.checkNonePrecompiledErrors();
                    // We always restart Pyodide for a clean state, regardless of whether we still
                    // need to wait below for sounds to finish -- the worker itself is done either way:
                    void terminateAndRestartPyodide();
                    // strype.graphics.stop() raises SystemExit to end the program early -- handleErrorTrace()
                    // (above) already treats that as a deliberate, silent exit rather than a real runtime
                    // error, and we do the same here: it's not "wasStoppedByUser" (the Stop button), so it
                    // should still wait for sounds below, just like a normal fall-off-the-end completion:
                    const hadRealError = possibleError != null && !possibleError.text.startsWith("SystemExit");
                    if (wasStoppedByUser || hadRealError) {
                        // Either the user already clicked Stop (which already stopped the sounds
                        // and set NotRunning), or the code ended with an uncaught error, in which
                        // case we stop any sounds immediately rather than waiting for them:
                        soundManager?.stopAllSounds();
                        useStore().pythonExecRunningState = PythonExecRunningState.NotRunning;
                    }
                    else {
                        // Normal completion with no error: keep showing "Stop" and wait for any
                        // still-playing sounds to finish naturally, as if there were an invisible
                        // wait_for_all_sounds_to_finish() at the end of the program. This must not
                        // block the main thread, and clicking Stop during this time (handled in
                        // runClicked()) will stop the sounds and resolve this early.
                        waitingForSoundsAfterNormalCompletion = true;
                        soundManager?.waitForAllSoundsToFinish().then(() => {
                            if (waitingForSoundsAfterNormalCompletion) {
                                waitingForSoundsAfterNormalCompletion = false;
                                useStore().pythonExecRunningState = PythonExecRunningState.NotRunning;
                                setPythonExecAreaLayoutButtonPos();
                            }
                        });
                    }
                }).catch((err) => {
                    // client.call() itself can reject -- not just resolve with a possibleError --
                    // e.g. if a sync request from the worker (see bridgeSync/makeRawRequest) couldn't
                    // reach the main thread because the service worker sync-message channel was briefly
                    // down (ServiceWorkerError). Without this handler that rejection went unhandled and
                    // the .then() above never ran, leaving the Run button stuck showing "Stop" with
                    // nothing running until the user clicked Stop then Run again to force a reset:
                    console.error("Python execution failed to complete: ", err);
                    setPythonExecAreaLayoutButtonPos();
                    // The worker may be left in a broken/uncertain state, so get a clean one for next time:
                    void terminateAndRestartPyodide();
                    soundManager?.stopAllSounds();
                    useStore().pythonExecRunningState = PythonExecRunningState.NotRunning;
                });

                // We make sure the number of errors shown in the interface is in line with the current state of the code
                // Note that a run time error can still occur later.                
                this.checkNonePrecompiledErrors();
            }, 1000);           
        },

        async execTestsCode() {
            // Triggered by the Run button while the Testing section is showing -- see runClicked() and appStore.requestTestRun()/testRunRequestId.
            // Both of these are also reflected in the button's :disabled state, but are
            // checked again here as a defensive guard, since the underlying Pyodide client only allows one
            // call() in flight at a time and throws "State is running, not idle" otherwise:
            if (this.isPythonExecuting || !isPythonWorkerReady.value) {
                return;
            }

            const client = getPythonClient();
            if (client == null) {
                return;
            }

            try {
                this.appStore.enqueueAnalyticsEvent("test_run", computeFrameSnapshot());
                this.appStore.flushAnalyticsQueue("critical");
            }
            catch (e) {
                console.error("Analytics error", e);
            }

            const pythonConsole = this.$refs.pythonConsole as HTMLTextAreaElement;
            // Like a normal Run, start by clearing the previous run's errors (and the previous tests' outcomes):
            this.appStore.wasLastRuntimeErrorFrameId = undefined;
            clearAllRuntimeErrors();
            clearAllTestOutcomes();
            this.appStore.lastTestRunOutcome = "not_run";

            // Separate Parser instances: Parser.parse() leaves internal state (e.g. exitFlag) set after
            // reaching a stop boundary, which would corrupt a second parse() call reusing the same instance.
            // We keep parser/testsParser afterwards: their getFramePositionMap() lets a pytest failure's
            // file/line be mapped back to the frame that caused it, the same way a normal Run's error is
            // highlighted.
            const parser = new Parser();
            // Only the imports and definitions go into the module the tests import: the main code section's
            // top-level statements are deliberately not run when testing.
            const mainCode = parser.parseJustImportsAndDefs();
            const importsCode = new Parser().parseJustImports();
            const testsParser = new Parser();
            const testsCode = testsParser.parseJustTests();
            // The test file is importsCode + the "from strype_user_code import *" line + testsCode (see
            // executeTests() in workers/python-execution.ts) -- used below to map a pytest failure's
            // file line back into testsCode's own (0-indexed) getFramePositionMap():
            const testsFileLinesBeforeTestsCode = importsCode.split("\n").length; // includes the "import *" line

            // Gather the libraries used by the project, same as a normal Run (see execPythonCode()):
            this.libraries = parser.getLibraries();
            const micropipLibraries: string[] = [];
            const userLibraries = {} as {[url: string] : Record<string, string>};
            for (const lib of this.libraries) {
                if (lib.startsWith("micropip:")) {
                    micropipLibraries.push(lib.slice("micropip:".length));
                }
                else {
                    const files = await getAvailableFilesFromLibrary(lib);
                    if (files != null) {
                        userLibraries[lib] = Object.fromEntries(files.map((v) => [v, v]));
                    }
                }
            }

            useStore().pythonExecRunningState = PythonExecRunningState.Running;
            // Clear the console first, as a normal Run does:
            pythonConsole.value = "Running tests...\n";
            this.switchToConsoleTab("always");

            // As for a normal Run: refresh the worker's "/local" from the cache first (so files added via the
            // File system tab since the last restart are visible), and answer file requests from the worker:
            await client.workerProxy.restoreLocalFs(listEntriesForWorker());
            const testFileRequestHandler = Comlink.proxy((asreq: SyncOrAsyncStrypePyodideWorkerRequest) => {
                if (asreq.kind != "sync") {
                    return;
                }
                const req = asreq.request;
                const resp = handleFileSyncRequests(req);
                resp.response.then(async (r: any) => {
                    await serviceWorkerReadyAndInControl();
                    await client.writeMessage({request: resp.request, response: r});
                }).catch(async (err) => {
                    await serviceWorkerReadyAndInControl();
                    await client.writeMessage({request: resp.request, error: err.toString()});
                });
            });
            if (!(await isServiceWorkerChannelResponsive(serviceWorkerChannel.baseUrl))) {
                console.error("Service worker sync channel not responding; file access during tests may fail");
            }

            client.call(client.workerProxy.executeTests, mainCode, importsCode, testsCode, micropipLibraries, userLibraries, typeof(this.appStore.strypeProjectLocation) === "string", isCloudMountReadOnly(), testFileRequestHandler).then((results: TestRunResults) => {
                let output: string;
                if (results.collectionError) {
                    output = `Could not run tests:\n${results.collectionError}\n`;
                    this.appStore.lastTestRunOutcome = "failed";
                    this.appStore.lastTestRunAt = Date.now();
                }
                else if (results.results.length == 0) {
                    output = "No tests found in the Test code section.\n";
                }
                else {
                    const failures = results.results.filter((r) => r.outcome != "passed");
                    output = `${results.results.length - failures.length} passed, ${failures.length} failed\n`;
                    for (const failure of failures) {
                        output += `\nFAILED ${failure.nodeId.split("::").pop()}:\n${failureDetailsToShow(failure.message)}\n`;
                        if (failure.printedOutput) {
                            output += `${this.$t("PEA.testPrintedOutput")}\n${failure.printedOutput}`;
                        }
                    }
                    this.highlightTestFailures(failures, parser, testsParser, testsFileLinesBeforeTestsCode);
                    this.recordTestOutcomes(results.results);
                }
                pythonConsole.value += output;
                pythonConsole.scrollTop = pythonConsole.scrollHeight;
                this.checkNonePrecompiledErrors();
            }).catch((err) => {
                console.error("Running tests failed: ", err);
                pythonConsole.value += `\nAn internal error occurred while running the tests: ${(err as Error)?.message ?? err}\n`;
                pythonConsole.scrollTop = pythonConsole.scrollHeight;
            }).finally(() => {
                useStore().pythonExecRunningState = PythonExecRunningState.NotRunning;
                // Restart Pyodide for a clean state, same as after a normal Run (see execPythonCode()):
                void terminateAndRestartPyodide();
            });
        },

        // Maps each failing test's pytest-reported crash location back to the Strype frame that caused
        // it, and highlights it the same way a normal Run's runtime error is highlighted (see
        // handleErrorTrace() in helpers/execPythonCode.ts, which this mirrors for the single-error case
        // Run always has -- here there can be several, one per failing test).
        highlightTestFailures(failures: TestRunResult[], mainParser: Parser, testsParser: Parser, testsFileLinesBeforeTestsCode: number): void {
            let firstFailureFrameId: number | undefined;
            for (const failure of failures) {
                if (!failure.crashFile || failure.lineno == null) {
                    // No reprcrash (e.g. a plain pytest.fail() reason), or it wasn't in either
                    // generated file we can map back to frames (e.g. inside a library pytest itself
                    // loaded) -- nothing to highlight for this one.
                    continue;
                }
                const positions = (failure.crashFile == "main") ? mainParser.getFramePositionMap() : testsParser.getFramePositionMap();
                // getFramePositionMap() is 0-indexed, matching the 1-indexed file line used by
                // pytest/Python conventions as lineno-1 (see handleErrorTrace()) -- except the tests
                // file also has testsFileLinesBeforeTestsCode extra prepended lines (the project's own
                // Imports section, plus the "from strype_user_code import *" line) that the Testing
                // section's own parsed code doesn't contain, hence the extra subtraction there:
                const lineIndex = failure.lineno - 1 - (failure.crashFile == "tests" ? testsFileLinesBeforeTestsCode : 0);
                const posInfo = positions[lineIndex];
                if (posInfo) {
                    const failedFrame = useStore().frameObjects[posInfo.frameId];
                    failedFrame.runTimeError = failure.crashMessage || failure.message;
                    // A failed assert statement is shown differently from other errors (a cross, not a warning triangle).
                    // Depending on the assert, pytest's one-line summary of it is "AssertionError: ..." or (for an assert it
                    // has rewritten to explain) just "assert ..."; any other error, e.g. a NameError evaluating it, isn't one:
                    if (failedFrame.frameType.type == AllFrameTypesIdentifier.assert && /^(AssertionError|assert)\b/.test(failure.crashMessage ?? "")) {
                        failedFrame.assertionFailed = true;
                    }
                    useStore().forceExpand(posInfo.frameId);
                    firstFailureFrameId ??= posInfo.frameId;
                }
            }
            if (firstFailureFrameId !== undefined) {
                useStore().wasLastRuntimeErrorFrameId = firstFailureFrameId;
            }
        },

        // Records on each test_ function in the Testing section whether it passed or failed in this run
        // (shown by a tick or a cross in its header). A test function that wasn't run has no outcome.
        recordTestOutcomes(results: TestRunResult[]): void {
            const store = useStore();
            const testFunctionFrames = store.frameObjects[store.getTestsFrameContainerId].childrenIds
                .map((frameId) => store.frameObjects[frameId])
                .filter((frame) => frame.frameType.type == AllFrameTypesIdentifier.funcdef);
            for (const frame of testFunctionFrames) {
                const name = (frame.labelSlotsDict[0].slotStructures.fields[0] as BaseSlot).code;
                // A node id is e.g. "test_strype_user_tests.py::test_name" (with "[...]" after the name for parametrised tests):
                const outcomes = results.filter((r) => r.nodeId.split("::").pop()?.split("[")[0] == name);
                if (outcomes.length > 0) {
                    frame.testOutcome = outcomes.every((r) => r.outcome == "passed") ? "passed" : "failed";
                }
            }
            store.lastTestRunOutcome = results.every((r) => r.outcome == "passed") ? "passed" : "failed";
            store.lastTestRunAt = Date.now();
        },

        checkNonePrecompiledErrors(){
            // As the UI should update first, we do it in the next tick. 
            this.$nextTick().then(() => {
                checkEditorCodeErrors();
                this.appStore.errorCount = countEditorCodeErrors();
                // If there is an error, we reach it and, if Turtle is active, we make sure we show the Python console
                if(this.appStore.errorCount > 0){
                    this.reachFirstError();
                    this.peaDisplayTabIndex = PEATabIndexes.console;
                }
            });
        },

        onFocus(): void {
            this.appStore.isEditing = false;
            this.peaDisplayTabIndex = PEATabIndexes.console;
        },

        handleConsoleFocusRequest(): void {
            // This method is responsible for handling when a focus on the console (textarea) is requrested programmatically
            // (typically when the Python input() function is encountered)
            
            //First we switch to the console if Graphics or Files was showing instead
            if(this.peaDisplayTabIndex == PEATabIndexes.graphics || this.peaDisplayTabIndex == PEATabIndexes.files){
                this.peaDisplayTabIndex = PEATabIndexes.console;
            }

            //In any case, then we focus the console (keep setTimeout rather than nextTick to have enough time to be effective)
            setTimeout(() => document.getElementById(getPEAConsoleId())?.focus(), 200);
        },

        handlePostInputConsole(): void {
            // This method is responsible for handling what to do after the console input (Python) has been invoked.
            // If there was a Turtle being shown, we get back to it. If not, we just stay on the console.
            if(this.graphicsImported != "none" && switchedToGraphicsTabAlreadyThisExecute){
                this.setDisplayTab(PEATabIndexes.graphics);
            }
        },

        onChange(): void {
            const consoleTextarea = this.$refs.pythonConsole as HTMLTextAreaElement;
            consoleTextarea.scrollTop = consoleTextarea.scrollHeight;
        },
       
        copyConsoleText(event?: Event): string | undefined {
            // Show an animation on the copy button, if that was what triggered this action (either clicked on it or via keyboard shortcut)
            if(event && ( event.type == CustomEventTypes.copyPEAConsoleText || (event.target as HTMLElement).classList.contains("console-copy-btn"))){
                this.copyConsoleTextBtnClicked = true;
            }

            // Copy the console text to the clipboard depends on the console context: if the console contains a text selection that's what is copied,
            // otherwise, the full console content is copied.
            // The copied content is returned.
            const pythonConsole = this.$refs.pythonConsole as HTMLTextAreaElement;
            if(pythonConsole){
                const isConsoleTextSelected = (pythonConsole.selectionStart != pythonConsole.selectionEnd);
                const textToCopy = (isConsoleTextSelected) ? pythonConsole.value.substring(pythonConsole.selectionStart, pythonConsole.selectionEnd) : pythonConsole.value;
                navigator.clipboard.writeText(textToCopy);
                return textToCopy;
            }

            return undefined;
        },

        handleKeyEvent(event: KeyboardEvent) {
            // Key events are captured by the UI to navigate the blue cursor and add frames -- for the console, we don't want to propagate the event
            // but we have to propagate at least for key up because otherwise we can't get the input validation of the console working well.
            if(event.type == "keyup" || event.type == "keydown"){
                this.appStore.ignoreKeyEvent = true;
            }
            if(event.key.toLowerCase() == "enter" && event.type == "keyup"){
                // With Safari, we don't get the focus back to the editor, so we need to explicitly give it to the right element.
                document.getElementById(getFrameUID(this.appStore.currentFrame.id))?.focus(); 
            }

            // As typing may result in the scrollbar appearing, we can check the position of the expand/collapse button here
            setPythonExecAreaLayoutButtonPos();
        },

        togglePEALayout(layoutMode: StrypePEALayoutMode, userTriggeredAction?: boolean){           
            // Save the layout mode with the project
            const previousLayoutMode = (this.appStore.peaLayoutMode ?? StrypePEALayoutMode.tabsCollapsed);
            this.appStore.peaLayoutMode = layoutMode;
              
            const newTabsLayout = (layoutMode == StrypePEALayoutMode.tabsCollapsed || layoutMode == StrypePEALayoutMode.tabsExpanded);
            const newExpandLayout = (layoutMode == StrypePEALayoutMode.tabsExpanded || layoutMode == StrypePEALayoutMode.splitExpanded);
            const tabsLayoutChanged  = (newTabsLayout != this.isTabsLayout);
            const expandLayoutChanged = (newExpandLayout != this.isExpandedPEA);
            // Only do something if a new layout is requested...
            if(tabsLayoutChanged || expandLayoutChanged ){                
                this.isTabsLayout = newTabsLayout;
                this.isExpandedPEA = newExpandLayout;

                // We handle the styling for the Python Execution Area (PEA)'s tab content sizing here.
                if(!this.isExpandedPEA){
                    // We can now reset the dimension of the flex div (containing the Turtle div) to set it to default size
                    const turtlePlaceholderContainer = document.getElementById(getPEAGraphicsContainerDivId()) as HTMLDivElement;
                    (turtlePlaceholderContainer.children[0] as HTMLDivElement).style.width = "";
                    (turtlePlaceholderContainer.children[0] as HTMLDivElement).style.height = "";
                    (document.getElementById(getPEATabContentContainerDivId()) as HTMLDivElement).style.maxHeight = "";                                     
                }
                else{
                    // When the PEA is maximized, we set the max height via styling: this rules over CSS.
                    setPythonExecutionAreaTabsContentMaxHeight();
                }

                // As now the dividers positions are saved by PEA layout modes, we need to set 
                // the right position of the divider between the commands and the PEA (in collapsed layouts)
                if((layoutMode == StrypePEALayoutMode.tabsCollapsed || layoutMode == StrypePEALayoutMode.splitCollapsed)
                    && this.appStore.peaCommandsSplitterPane2Size && this.appStore.peaCommandsSplitterPane2Size[layoutMode] != undefined){
                    vueComponentsAPIHandler.commandsComponentAPI?.setCommandsSplitterPane2Size(this.appStore.peaCommandsSplitterPane2Size[layoutMode] as number);
                }
                // Retrieve potential divider value from previous mode if needs to persist in new layout
                if(this.appStore.editorCommandsSplitterPane2Size){
                    this.appStore.editorCommandsSplitterPane2Size[layoutMode] = this.appStore.editorCommandsSplitterPane2Size[previousLayoutMode];
                }
                if(tabsLayoutChanged && !expandLayoutChanged && this.appStore.peaCommandsSplitterPane2Size){
                    this.appStore.peaCommandsSplitterPane2Size[layoutMode] = this.appStore.peaCommandsSplitterPane2Size[previousLayoutMode];
                }
                
                // A delay can occur when we swap between the tabs / split layout or between split directions,
                // so we need a delay to make sure the splitter has operated properly (we do it in any case)
                const refreshUITimeout = 100;
                if(expandLayoutChanged){
                    // Other parts of the UI need to be updated when the PEA default size is changed, so we emit an event
                    // (in case we rely on the current changes, we do it a bit later)
                    setTimeout(() => document.dispatchEvent(new CustomEvent(CustomEventTypes.pythonExecAreaExpandCollapseChanged, {detail: this.isExpandedPEA})),
                        refreshUITimeout);
                }                
                setTimeout(() => {
                    document.getElementById(getPEATabContentContainerDivId())?.dispatchEvent(new CustomEvent(CustomEventTypes.pythonExecAreaSizeChanged));
                }, refreshUITimeout + 100);

                // A change of layout triggers a modification notification only when the user actively changed it (flagged by "userTriggeredAction")
                if(userTriggeredAction){
                    this.appStore.isEditorContentModified = true;
                    this.appStore.editorLastModificationAt = Date.now();
                }
            }
        },

        reachFirstError(): void {
            setTimeout(() => {
                // We should get only the run time error here, or at least 1 precompiled error
                // but for sanity check, we make sure it's still there
                const errors = getEditorCodeErrorsHTMLElements();
                if(errors && errors.length > 0){
                    // The Strype Menu handles already navigation of errors, so we use it to navigate to the first error...
                    vueComponentsAPIHandler.menuComponentAPI?.setCurrentErrorNavIndex(-1); 
                    vueComponentsAPIHandler.menuComponentAPI?.goToError(null, true);
                }
            }, 200);
        },

        clear(): void {
            // This method clears the UI elements and flags related to Python code execution.
            (document.getElementById(getPEAConsoleId()) as HTMLTextAreaElement).value = "";

            if(useStore().pythonExecRunningState) {
                useStore().pythonExecRunningState = PythonExecRunningState.RunningAwaitingStop;              
            }
            pressedKeys = {};
            mostRecentClickDetails = null;
            mostRecentClickedItems = [];
            mostRecentMouseDetails = {x:0, y:0, buttonsPressed: [false, false, false]};
            sendNextKey = () => {};
            renderer.clear();
            this.redrawCanvas();

            // This is only called when a project is loaded: the File system tab must show its files
            // (its pinned files are restored into "/local" just after this call)
            this.projectLoadCount++;
        },

        // Note: this is called from our graphics API in strype_graphics_input_internal.ts
        // Returns a data: base64 URL with the content if found, or undefined if not
        loadLibraryAsset(libraryShortName: string, fileName: string) : Promise<string | undefined> {
            const fullLibraryAddress = this.libraries.find((lib) => getLibraryName(lib) === libraryShortName);
            if (fullLibraryAddress) {
                // Only search that library for the file:
                return getAssetFileFromLibrary(fullLibraryAddress, fileName).then(async (result) => {
                    if (result) {
                        const base64 = await bufferToBase64(result.buffer);
                        const type = result.mimeType ?? "application/octet-stream"; // fallback if MIME is unknown
                        return `data:${type};base64,${base64}`;
                    }
                    else {
                        return undefined;
                    }
                });
            }
            return Promise.resolve(undefined);
        },

        overrideGraphics(background: OffscreenCanvas | HTMLImageElement | null, imageToShowCentered: OffscreenCanvas | HTMLImageElement | null) : void {
            if (background && imageToShowCentered) {
                this.graphicsOverride = {background, imageToShowCentered};
            }
            else {
                this.graphicsOverride = null;
            }
            this.switchToGraphicsTab("always");
        },
        
        redrawCanvasIfNeeded() : void {
            // Draws canvas if anything has changed:
            if (renderer.isDirty() || turtleDirty) {
                this.switchToGraphicsTab("ifFirstCallDuringExecute");
                this.redrawCanvas();
            }
        },
        redrawCanvas() : void {
            const domCanvas = this.$refs.pythonGraphicsCanvas as HTMLCanvasElement;
            const c = targetCanvas;
            if (c == null || domCanvas == null) {
                // We can't redraw if there's no canvas
                // Note that in theory domCanvas should always be present.  But in practice it seems to sometimes be null.
                // I believe this is because we are redrawing on animation frames, which may be at an awkward moment when
                // Vue is reconstructing the DOM after changes, and thus it is possible the refs are not updated with the
                // latest DOM canvas element.  Not 100% sure, though.  In any case, we just skip the redraw that frame.
                return;
            }
            // We clear the full canvas size including the bit which might not be drawn on
            // because of the canvas aspect ratio meaning the whole image is not used:
            targetContext?.clearRect(0, 0, c.width, c.height);
            
            // The HTML canvas has 0,0 in the top left and 800, 600 in the bottom right (i.e. positive Y downward)
            // Our actors have positions where 0,0 is in the middle, and positive Y upward
            // with a bounds from -399, -299 to 400, 300.  0,0 in actor coordinates is actually 399, 300 in the canvas
            // because of this translation.
            // We can't do this by using translate etc on targetContent because to flip the Y axis we'd need to
            // use scale() which would flip the Y axis and thus mirror all the images vertically.  So we need to
            // translate ourselves.  All the examples here assume a width of 800 but we don't hardcode it.
            const mapX = function(x : number) : number {
                // Maps e.g. -50 to 349, 0 to 399, 50 to 449,
                return x + graphicsCanvasLogicalWidth / 2 - 1;
            };
            const mapY = function(y : number) : number {
                // Maps e.g. -50 to 450, 0 to 400, 50 to 350,
                return graphicsCanvasLogicalHeight / 2 - y;
            };
            // Also: we must scale the canvas from the logical 800x600 to its actual on-screen size.  This
            // we can do with a scale transformation.  We find which dimension must shrink most (smallest scale value)
            // then use that for both scale dimensions so we preserve the aspect ratio:
            const scaleToFitX = c.width / graphicsCanvasLogicalWidth;
            const scaleToFitY = c.height / graphicsCanvasLogicalHeight;
            this.scaleToFit = Math.min(scaleToFitX, scaleToFitY);
            targetContext?.save();
            targetContext?.scale(this.scaleToFit, this.scaleToFit);
            domCanvas.setAttribute("data-scale", this.scaleToFit.toString());

            let itemsToDraw: {
                x: number;
                y: number;
                rotation: number;
                scale: number;
                img: ImageBitmap | OffscreenCanvas | HTMLImageElement
            }[];
            if (this.graphicsOverride) {
                itemsToDraw = [
                    {x: 0, y: 0, rotation: 0, scale: 1, img: this.graphicsOverride.background},
                    {x: 0, y: 0, rotation: 0, scale: 1, img: this.graphicsOverride.imageToShowCentered},
                ];
            }
            else {
                itemsToDraw = renderer.getItemsToDraw();
            }
            
            for (let obj of itemsToDraw) {
                if (obj.rotation != 0) {
                    // These translations are in terms of the 0,0 top left system, but we call mapX/mapY
                    // on the coords we pass in, so it works out:
                    targetContext?.save();
                    targetContext?.translate(mapX(obj.x), mapY(obj.y));
                    targetContext?.rotate(-obj.rotation * Math.PI / 180);
                    targetContext?.scale(obj.scale, obj.scale);
                    targetContext?.drawImage(obj.img, -0.5 * obj.img.width, -0.5 * obj.img.height);
                    targetContext?.restore();
                } 
                else {
                    // Simpler case; no rotation means we can use single call:
                    let dwidth = obj.scale * obj.img.width;
                    let dheight = obj.scale * obj.img.height;
                    targetContext?.drawImage(obj.img, mapX(obj.x) - dwidth*0.5, mapY(obj.y)-dheight*0.5, dwidth, dheight);
                }
            }
            renderer.resetDirty();
            // Restore the scale:
            targetContext?.restore();
            
            // Actually copy the resulting off-screen image to the DOM canvas:
            // When the graphics tab has never been selected, the off-screen image can be empty
            // which gives an error:
            if (c.width > 0 && c.height > 0 && domContext) {
                // Important on Safari to clear the canvas first, otherwise the new frame
                // gets blended on top.  Firefox and Chrome don't do this by default (different alpha blending mode?):
                domContext.fillStyle = "#808080";
                domContext.fillRect(0, 0, domCanvas.width, domCanvas.height);
                // The target canvas can be smaller than the real one, and we want to centre it:
                domContext.drawImage(c, (domCanvas.width - (targetCanvas?.width ?? 0)) / 2, (domCanvas.height - (targetCanvas?.height ?? 0)) / 2);

            }
            if (domContext && turtlePixiHandler && turtleDirty && this.graphicsOverride == null) {
                // Draw turtle on, too:
                turtlePixiHandler.update();
                turtlePixiHandler.animate();
                domContext.drawImage(turtleCanvas, (domCanvas.width - (turtleCanvas.width)) / 2, (domCanvas.height - (turtleCanvas.height)) / 2);
                turtleDirty = false;
            }
        },
        getLogicalMouseCoords(event: MouseEvent) {
            const domCanvas = this.$refs.pythonGraphicsCanvas as HTMLCanvasElement;
            // We use the centres to align real bounding box and scaled:
            const scaledWidth = graphicsCanvasLogicalWidth * this.scaleToFit;
            const scaledHeight = graphicsCanvasLogicalHeight * this.scaleToFit;
            let b = domCanvas.getBoundingClientRect();

            // Offsets relative to centre of item, from -0.5 to +0.5
            const offsetX = event.offsetX - b.width / 2;
            // We have to invert the Y axis because positive is up there, hence * -1 on the end:
            const offsetY = (event.offsetY - b.height / 2) * -1;

            // The logical world has no single centre pixel on either axis (both width and height are
            // even), so world x runs from -(graphicsCanvasLogicalWidth / 2 - 1) to +graphicsCanvasLogicalWidth / 2
            // (e.g. -399 to 400 for the default 800-wide world) -- and the same shape of asymmetry applies to y
            // (see mapX/mapY in redrawCanvas()). But mapY is the mirror image of mapX (canvas rows increase
            // downward while world y increases upward), and that flip is exactly what the offsetY calculation
            // above already inverts. As a result, the plain centre-offset calculation below happens to come out
            // equal to mapY's inverse with no further adjustment, whereas for X (not flipped) it doesn't: the
            // "+ 1" below corrects that. Without it, mouse positions were reported one logical unit further left
            // than the world actually extends (e.g. -400 instead of -399).
            const adjustedX = (offsetX / scaledWidth) * graphicsCanvasLogicalWidth + 1;
            const adjustedY = (offsetY / scaledHeight) * graphicsCanvasLogicalHeight;
            return {adjustedX, adjustedY};
        },
        // The raw continuous coordinates from getLogicalMouseCoords() can slightly overshoot the
        // world edge (e.g. -399.2 or 400.2) because the rounding tolerance used to decide whether the
        // mouse is within the world at all (see the comment in graphicsCanvasMouseDown()) is half a
        // logical unit wider than the world itself. Once a position has passed that admission check,
        // clamp it to the world's exact bounds before reporting it to Python code.
        clampToWorldBounds(x: number, y: number) {
            const minX = -(graphicsCanvasLogicalWidth / 2 - 1);
            const maxX = graphicsCanvasLogicalWidth / 2;
            const minY = -(graphicsCanvasLogicalHeight / 2 - 1);
            const maxY = graphicsCanvasLogicalHeight / 2;
            return {x: Math.min(maxX, Math.max(minX, x)), y: Math.min(maxY, Math.max(minY, y))};
        },
        graphicsCanvasMouseDown(event: MouseEvent) {
            const {adjustedX, adjustedY} = this.getLogicalMouseCoords(event);
            // We check against the rounded coordinate (i.e. the integer world position it will actually
            // be treated as) rather than the raw continuous one. Checking the raw value against the world
            // bounds directly would give the two extreme values (-399 and 400) only half as wide a range of
            // real mouse positions to land on as every other value gets (since the bound itself cuts off the
            // other half of their rounding range), which in practice made them nearly impossible to reach
            // with an actual mouse -- see the mouse hover coordinate display test in graphics.spec.ts.
            const roundedX = Math.round(adjustedX);
            const roundedY = Math.round(adjustedY);

            if (roundedX >= -(graphicsCanvasLogicalWidth / 2 - 1) && roundedX <= graphicsCanvasLogicalWidth / 2 &&
                roundedY >= -(graphicsCanvasLogicalHeight / 2 - 1) && roundedY <= graphicsCanvasLogicalHeight / 2) {
                mostRecentClickedItems = renderer.calculateAllOverlappingAtPos(adjustedX, adjustedY);
                const {x: clampedX, y: clampedY} = this.clampToWorldBounds(adjustedX, adjustedY);
                mostRecentClickDetails = {x: clampedX, y: clampedY, button: event.button, clickCount: event.detail};
                if (event.button < mostRecentMouseDetails.buttonsPressed.length) {
                    mostRecentMouseDetails.buttonsPressed[event.button] = true;
                }
            }

            // If we're running, don't propagate it into a right-click menu, for example:
            if (this.isPythonExecuting) {
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
            }
        },
        graphicsCanvasMouseMove(event: MouseEvent) {
            const {adjustedX, adjustedY} = this.getLogicalMouseCoords(event);
            // See the comment in graphicsCanvasMouseDown() about why we check the rounded coordinate:
            const roundedX = Math.round(adjustedX);
            const roundedY = Math.round(adjustedY);

            if (roundedX >= -(graphicsCanvasLogicalWidth / 2 - 1) && roundedX <= graphicsCanvasLogicalWidth / 2 &&
                roundedY >= -(graphicsCanvasLogicalHeight / 2 - 1) && roundedY <= graphicsCanvasLogicalHeight / 2) {
                const {x: clampedX, y: clampedY} = this.clampToWorldBounds(adjustedX, adjustedY);
                mostRecentMouseDetails.x = clampedX;
                mostRecentMouseDetails.y = clampedY;
                this.mouseCoordsToShow = "(" + roundedX + ", " + roundedY + ")";
                this.updateHoverCoordsDisplay(roundedX, roundedY);
            }
            else {
                this.mouseCoordsToShow = undefined;
            }
        },
        // Positions the hover coordinates label over the drawn world (which is centred in the canvas and scaled
        // to fit, so it doesn't necessarily fill it). The label is bottom-left, unless the mouse is in the
        // bottom-left cell of a 4x4 grid over the world, in which case it moves to the top-right:
        updateHoverCoordsDisplay(roundedX: number, roundedY: number) {
            const domCanvas = this.$refs.pythonGraphicsCanvas as HTMLCanvasElement | undefined;
            if (!domCanvas) {
                return;
            }
            const scaledWidth = graphicsCanvasLogicalWidth * this.scaleToFit;
            const scaledHeight = graphicsCanvasLogicalHeight * this.scaleToFit;
            this.hoverCoordsBoundsStyle = {
                left: (domCanvas.offsetLeft + (domCanvas.clientWidth - scaledWidth) / 2) + "px",
                top: (domCanvas.offsetTop + (domCanvas.clientHeight - scaledHeight) / 2) + "px",
                width: scaledWidth + "px",
                height: scaledHeight + "px",
            };
            this.hoverCoordsAtTopRight = roundedX <= -graphicsCanvasLogicalWidth / 4 && roundedY <= -graphicsCanvasLogicalHeight / 4;
        },
        graphicsCanvasMouseExit(event: MouseEvent) {
            this.mouseCoordsToShow = undefined;
        },
        graphicsCanvasMouseUp(event: MouseEvent) {
            if (event.button < mostRecentMouseDetails.buttonsPressed.length) {
                mostRecentMouseDetails.buttonsPressed[event.button] = false;
            }
        },
        consumeLastClickedItems() : SpriteHandle[] {
            const r = mostRecentClickedItems;
            mostRecentClickedItems = [];
            return r;
        },
        consumeLastClickDetails() : { x: number, y: number, button: number, clickCount: number } | null {
            const d = mostRecentClickDetails;
            mostRecentClickDetails = null;
            return d;
        },
        getMouseDetails(): {x: number, y: number, buttonsPressed: boolean[]} {
            return mostRecentMouseDetails;
        },
        graphicsCanvasKeyDown(event: KeyboardEvent) {
            pressedKeys[keyMapping.get(event.key) ?? event.key.toLowerCase()] = true;
        },
        graphicsCanvasKeyUp(event: KeyboardEvent) {
            const keyname = keyMapping.get(event.key) ?? event.key.toLowerCase();
            pressedKeys[keyname] = false; 
            sendNextKey(keyname);
        },

        handleContextMenuOpened() {
            document.dispatchEvent(new CustomEvent(CustomEventTypes.requestAppNotOnTop, {detail: true}));
        },

        handleContextMenuClosed(){
            this.appStore.isContextMenuKeyboardShortcutUsed=false;
            this.showContextMenu = false;
            document.dispatchEvent(new CustomEvent(CustomEventTypes.requestAppNotOnTop, {detail: false}));
        },

        handleContextMenu(event: MouseEvent): void {
            const isContextMenuForGraphics = ((event.target as HTMLElement)?.id ?? "") == "pythonGraphicsCanvas";

            // Do not show any menu if the user's code is being executed and we are using Graphics 
            if(this.isPythonExecuting && isContextMenuForGraphics){
                return;
            }
            
            event.stopPropagation();
            event.stopImmediatePropagation();
            event.preventDefault();            

            this.appStore.contextMenuShownId = "PEAcontextmenu";
            
            // Overwrite readonly properties clientX and clientY (to position the menu if needed)
            setContextMenuEventClientXY(event);
           
            // Create the menu content here and open it (for Graphis: "download screenshot", for the console: "Copy" and "Download")
            this.frameContextMenuItems = (isContextMenuForGraphics) 
                ? [{label: this.$t("contextMenu.screenshotPEA"), onClick: this.screenshotGraphicsArea}]
                : [{label: this.$t("contextMenu.copy"), onClick: this.copyConsoleText, shortcut: `${(isMacOSPlatform()) ? "⌘" : (this.$t("contextMenu.ctrl")+"+")}⇧${isMacOSPlatform() ? "" : "+"}C`},
                    {label: this.$t("contextMenu.screenshotPEA") + "...", onClick: this.screenshotConsole}];
            this.showContextMenuAtCoordPos.x = event.x;
            this.showContextMenuAtCoordPos.y = event.y;
            this.showContextMenu = true;
        },

        async screenshotGraphicsArea() {
            // The screenshot Graphics area can take two paths depending on the context:
            // if we are using Strype Graphics (Media API), then we convert the Strype offscreen canvas "directly",
            // if we are using Turtle, we convert the turtle offscreen canvas "directly".
            if (this.graphicsImported == "none") {
                return;
            }

            let offScreenCanvasToUse = (this.graphicsImported == "turtle") ? turtleCanvas : targetCanvas;

            const blob : Blob = await (offScreenCanvasToUse as any).convertToBlob({ type: "image/png" });

            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `strype-${getDateTimeFormatted(new Date(Date.now()))}.png`;

            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            // Clean up
            URL.revokeObjectURL(url);
        },

        async screenshotConsole(): Promise<void> {
            // The screenshot of the console cannot be directly invoked on the textarea element like we do on the Graphics' canvas.
            // So instead, we use HTML2Canvas to draw a representation of our textarea, then follow the same logic than Graphics' canvas.
            // The small tweak is HTML2Canvas can take forever to generate its canvas, because of internal work issues and DOM parsing.
            // When the textarea content is big, the canvas generation is significantly slow. So to having hanging, we always do the generation
            // operation outside our editor window (in a separate iframe). We also show the progess bar so it is clear the UI is busy.
            vueComponentsAPIHandler.appComponentAPI?.applyShowAppProgress({requestAttention: true, message: this.$t("appMessage.downloadPEAConsole")});    
            const textarea = this.$refs.pythonConsole as HTMLTextAreaElement;
            const textareaStyle = getComputedStyle(textarea);

            const html2canvasIframe = document.createElement("iframe");

            html2canvasIframe.style.position = "fixed";
            html2canvasIframe.style.right = `-${textarea.clientWidth + 20}px`; // We offset the iframe by at least it's own width + extra for safety
            html2canvasIframe.style.top = "0";
            html2canvasIframe.style.width = `${textarea.clientWidth + 20}px`; // Adapt the iframe to the console size, with extra 20px both dimensions
            html2canvasIframe.style.height = `${textarea.clientHeight + 20}px`; // Adapt the iframe to the console size, with extra 20px both dimensions
            html2canvasIframe.style.border = "0";

            document.body.appendChild(html2canvasIframe);
            const html2canvasIframeDoc = html2canvasIframe.contentDocument;
            if(html2canvasIframeDoc){
                // Prepare the content. We need to set the div width in a way we replicate as much as possible the textarea console.
                // That is, we need to consider the original console width, bar its internal scrollbar.
                const style = html2canvasIframeDoc.createElement("style");
                style.textContent = `
.pea-mirror {
    color: ${textareaStyle.color};
    background-color: ${textareaStyle.backgroundColor};
    width: ${textarea.scrollWidth/* - (textarea.offsetWidth - textarea.clientWidth - parseFloat(textareaStyle.borderLeftWidth.replace("px","")) - parseFloat(textareaStyle.borderLeftWidth.replace("px", "")))*/}px;
    height: ${textarea.clientHeight}px;
    padding: ${textareaStyle.padding};
    margin: ${textareaStyle.margin};
    overflow-y: hidden;
    font-family: ${textareaStyle.fontFamily};
    font-size: ${textareaStyle.fontSize};
    font-weight: ${textareaStyle.fontWeight};
    font-style: ${textareaStyle.fontStyle};
    tab-size: ${textareaStyle.tabSize};
    line-height: ${textareaStyle.lineHeight};
    letter-spacing: ${textareaStyle.letterSpacing};
    letter-spacing: ${textareaStyle.letterSpacing};
    word-spacing: ${textareaStyle.wordSpacing};
    white-space: ${textareaStyle.whiteSpace};
    white-space-collapse: ${textareaStyle.whiteSpaceCollapse};
    overflow-wrap: ${textareaStyle.overflowWrap};
    word-break: ${textareaStyle.wordBreak};
    box-sizing: ${textareaStyle.boxSizing};
}`;

                html2canvasIframeDoc.head.appendChild(style);
                // Create the mirror with its text directly within body as a literal HTML string addition,
                // because using standard Document API (createElement(), appendChild(), etc.) is significantly slower,
                // even with the necessary HTML-escaping characters transformation.
                html2canvasIframeDoc.body.innerHTML += `<div id=\"PEAMirror\" class=\"pea-mirror\">${escape(textarea.value)}</div>`;
                const peaConsoleMirror = html2canvasIframeDoc.querySelector("#PEAMirror") as HTMLDivElement;
                if(peaConsoleMirror){
                    peaConsoleMirror.scrollTop = textarea.scrollTop;
                    const canvas = await html2canvas(peaConsoleMirror as HTMLDivElement);
                    canvas.toBlob((blob) => {
                        if(blob){
                            // Download here
                            const url = URL.createObjectURL(blob);
                            const link = document.createElement("a");
                            link.href = url;
                            link.download = `strype-${getDateTimeFormatted(new Date(Date.now()))}.png`;
                            link.click();
                            
                            // Clean after ourselves 
                            URL.revokeObjectURL(url);
                            document.body.removeChild(html2canvasIframe);
                           
                            // Stop the progress bar
                            vueComponentsAPIHandler.appComponentAPI?.applyShowAppProgress({requestAttention: false});
                        }    
                    });
                }
            }
        },
        
        downloadWAV(src: AudioBuffer, filenameStem: string) {
            if (soundManager == null) {
                // Since downloadWAV is triggered by a mouse click we should be able to create the sound manager now:
                createOrGetAudioContext();
                soundManager = new SoundManager(this);
            }
            soundManager?.downloadWAV(src, filenameStem);
        },
        
        updateCompactTabHeaders() {
            const controlsDiv = document.getElementById(getPEAControlsDivId());
            if (!controlsDiv) {
                return;
            }
            // Always try the full labels first, whatever we are showing now. This is done directly on the DOM so that
            // we can measure straight away (and so before the browser paints):
            controlsDiv.classList.remove("pea-compact-tabs");
            // The headers wrap if some visible one sits lower than the first:
            const tabs = Array.from(controlsDiv.querySelectorAll<HTMLElement>(".nav-item")).filter((el) => el.offsetParent != null);
            this.compactTabHeaders = tabs.some((el) => el.offsetTop != tabs[0].offsetTop);
            controlsDiv.classList.toggle("pea-compact-tabs", this.compactTabHeaders);
        },

        doHighlightPythonRunningState(){
            // This method is called when we want to draw attention on the "running state" of the Strype project.
            // This is achieved using CSS only, so we just use a flag to trigger a CSS change, and reset it after a decent amount of time.
            this.highlightPythonRunningState = true;
            setTimeout(() => this.highlightPythonRunningState = false, 4000);
        },
    },
});
</script>

<style lang="scss">
    .pea-component.#{$strype-classname-expanded-pea} {
        width: 100vw;
        top: #{$pea-expanded-overlay-splitter-pane2-size-value}vh;
        bottom: 0px;
        left: 0px;
        position: fixed;
        margin: 0px !important;
        z-index: 501;
    }

    .no-43-ratio-collapsed-PEA {
        height: calc(100% - $strype-python-exec-area-margin);
    }

    .pea-controls-div {
        display: flex;
        column-gap: 5px;        
        width:100%;
        background-color: $pea-outer-background-color;
        align-items: center;
    }

    // The free space between the tabs and the Run button, which holds the overall outcome of the last test run: a pill
    // with white text, made of two adjoining parts, the tick or cross (fixed size) and the word "Pass"/"Fail". The slot is a
    // wrapping row, fixed to one line high with the overflow hidden, and reversed: the icon is first in the DOM so is placed
    // at the end of the line, with the text before it when there is room for both. Otherwise the text wraps onto a second
    // line and is clipped, leaving just the icon, which keeps its own size. The tick or cross is an
    // SVG in the text colour, centred in the icon part.
    // The same look as the badge in a test function's header (see FrameHeader.vue), but with its own class names as these
    // styles are global.
    .pea-test-outcome-slot {
        flex: 1 1 0;
        min-width: 0;
        display: flex;
        flex-direction: row-reverse;
        flex-wrap: wrap;
        align-content: flex-start;
        overflow: hidden;
        height: 1.6em;
        font-size: 0.85em;
        font-weight: 600;
        line-height: 1.6;
        color: #fff;
        white-space: nowrap;
        user-select: none;
    }
    // In the tests mode we always keep enough room for the icon part:
    .pea-test-outcome-slot-reserved {
        min-width: 2.2em;
    }
    .pea-test-outcome-icon, .pea-test-outcome-text {
        background-color: #706e6e; // grey: out of date, as the code has been edited since the tests were run
    }
    .pea-test-outcome-icon {
        box-sizing: border-box;
        width: 2.2em;
        height: 1.6em; // the full height of the pill, and of the slot: the wrapped text part must not show beneath it
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 0.6em;
    }
    // The text part overlaps the icon by 0.6em (negative margin), in front of it, so that the rounded left end of the icon isn't
    // seen as a gap between the two parts; they are the same colour so look like one pill. The overlap is only over the empty
    // space to the left of the icon's symbol (which is centred in its 2.2em, so starts about 0.6em in), and the padding after
    // the text leaves about 0.3em between the text and the symbol:
    .pea-test-outcome-text {
        position: relative; // to be in front of the icon part, which it overlaps
        padding: 0 0.3em 0 0.6em;
        margin-right: -0.6em;
        border-radius: 0.6em 0 0 0.6em;
    }
    .pea-test-outcome-passed .pea-test-outcome-icon, .pea-test-outcome-passed .pea-test-outcome-text {
        background-color: #2a8a3a;
    }
    .pea-test-outcome-failed .pea-test-outcome-icon, .pea-test-outcome-failed .pea-test-outcome-text {
        background-color: #c94c4c;
    }

    .pea-controls-button {
        z-index: 10;
        border-radius: 10px;
        border: 1px solid transparent;
        outline: none;
        background-color: transparent;
    }

    .pea-controls-div button:hover {
        border-color: lightgray !important;
    }

    .expanded-PEA-controls {
        border-top: black 1px solid;
    }

    .python-running {
        color: red;
    }
    
    @keyframes pulse {
        0%   { box-shadow: 0 0 5px red; }
        12.5%  { box-shadow: 0 0 40px red; }
        25%  { box-shadow: 0 0 5px red; }
        37.5%  { box-shadow: 0 0 40px red; }
        50%  { box-shadow: 0 0 5px red; }
        37.5%  { box-shadow: 0 0 40px red; }
        75%  { box-shadow: 0 0 5px red; }
        100% { box-shadow: 0 0 5px red; }
    }

    #runButton.highlighted {
        animation: pulse 1s ease infinite;
    }

    .#{$strype-classname-pea-toggle-layout-buttons-container} {
        position: absolute;
        bottom: $strype-python-exec-area-layout-buttons-pos-offset;
        right: $strype-python-exec-area-layout-buttons-pos-offset;
        display: flex;
        column-gap: 5px;
        padding: 3px 3px;
        border-radius: 5px;
        background: rgba(69, 68, 68, 0.8) !important;
    }

    .#{$strype-classname-pea-toggle-layout-buttons-container} > div {
        line-height: 0px; // Thanks copilot! needs to be 0 for making sure the divs are same heights as content
    }

    .pea-toggle-layout-button {
        color: white;
        cursor: pointer;
        width: 20px;
        height: 20px;
    }
    .pea-toggle-layout-button:hover {
        color: #ddd;
    }

    .pea-toggle-layout-button.pea-toggle-layout-button-selected {
        color: yellow;
    }

    .console-copy-btn {
        position: absolute;
        color: white;
        top: $strype-python-exec-area-layout-buttons-pos-offset;
        right: $strype-python-exec-area-layout-buttons-pos-offset;
        padding: 3px 3px;
        border-radius: 5px;
        background: rgba(69, 68, 68, 0.8);
    }

    
    .flash-background {
        animation: flash-bg-anim 300ms ease-out;
    }   

    @keyframes flash-bg-anim {
        0%   { background-color: init; color: init; }
        50%   { background-color: #c3beae; color: black; }
        100% { background-color: init; color: init; }
    }
    
    .show-error-icon {
        padding: 0px 2px; 
        border: 2px solid #d66;
    }

    .pea-controls-div {
        position: relative;
    }

    .pea-controls-width-probe {
        position: absolute;
        left: 0;
        right: 0;
        top: 0;
        height: 0;
        pointer-events: none;
    }

    // The extra class is for specificity over Bootstrap's own display: block on the nav-link
    .pea-controls-div .pea-display-tab.nav-link {
        // Icon and label side by side, with a gap between them (which goes along with a hidden label):
        display: flex;
        align-items: center;
        column-gap: 0.3em;
    }

    .pea-display-tab {
        --bs-nav-link-color: black;
        --bs-nav-link-hover-color: black;
        --bs-nav-tabs-border-radius: 0.25rem;
        // Slightly tighter than Bootstrap's 1rem default, so the tab bar (now with a third,
        // Files, tab) doesn't feel as spread out:
        --bs-nav-link-padding-x: 0.65rem;
    }

    // When there isn't room for the labels, show only the icons (the tooltip names the tab):
    .pea-compact-tabs .pea-tab-label {
        display: none;
    }

    .pea-hidden-tab {
        // !important: Bootstrap's own nav-link display rule is at least as specific as this one
        display: none !important;
    }

    .pea-display-tab:hover {
        background-color: lightgray !important;
    }

    .pea-turtle-img {
        width: 1.3em;
    }

    .pea-layout-img-button {
        width: 16px;
        height: 16px;
        cursor: pointer;
        vertical-align: middle;

    }

    .pea-play-img {
        width: 16px;
        vertical-align: sub;
    }

    .pea-tab-content-container {
        width: 100%;
        position: relative;
    }

    // Scoped to only when the Files tab is showing -- deliberately not applied to the
    // Graphics/Console layout (the Splitpanes-based sibling further down), which must render
    // exactly as before. Without this, a child taller than this container's own height (whether
    // that height comes from the aspect-ratio rule just below, or from .pea-component's own
    // "no-43-ratio-collapsed-PEA"/expanded-mode height elsewhere) forces this container itself to
    // grow to fit that content instead of clipping it -- the CSS auto-minimum-size behaviour that
    // "overflow: visible" (the default) leaves in place. That defeats FileSystemPane.vue's own
    // .file-system-pane overflow:auto: if this container just keeps growing instead, the pane
    // never actually overflows *its own* box, so it never shows a scrollbar -- the oversized
    // content is only clipped (with no scrollbar at all) by whatever ancestor finally does have a
    // hard, non-content-based size (in practice, the outer Splitpanes pane). This one line
    // establishes this container's own height as authoritative, so .file-system-pane's own
    // overflow:auto is what actually engages:
    .pea-tab-content-container.pea-files-showing {
        overflow: hidden;
    }

    .pea-tab-content-container.pea-43-ratio {
        aspect-ratio: 4/3;
    }

    textarea {
        -webkit-box-sizing: border-box; /* Safari/Chrome, other WebKit */
        -moz-box-sizing: border-box;    /* Firefox, other Gecko */
        box-sizing: border-box;         /* Opera/IE 8+ */
        resize: none !important;
    }
    
    .pea-console {
        width:100%;
        height: 100%;
        background-color: #333;
        color: white;
        font-size: 15px;
        tab-size: 8;
        font-family: monospace;
    }

    .pea-console:disabled {
        -webkit-text-fill-color: #ffffff; // Required for Safari
        color: white;
    }

    // Mac Safari: always show scrollbar (when content is large enough to require one), and make it light
    .pea-console::-webkit-scrollbar {
        width: 8px;
    }

    .pea-console::-webkit-scrollbar-track {
        background: #333;
    }

    .pea-console::-webkit-scrollbar-thumb {
        background: #888;
        border-radius: 5px;
    }

    .pea-graphics-container {
        width:100%;
        height: 100%;
        background-color: grey;
        overflow:auto;
        position: relative;
    }

    .pea-files-container {
        width:100%;
        height: 100%;
    }


    .pea-graphics-container > div {
        display: flex;
        align-items: center;
        justify-content: center;
    }

    .pea-graphics-div {
        background-color: white;
        outline: none;
    }
    
    // Covers the drawn world, ignoring the mouse so the canvas still gets all mouse events:
    .pea-hover-coords-bounds {
        position: absolute;
        pointer-events: none;
    }

    // White text with a black outline so it's legible over any graphics:
    .pea-hover-coords {
        position: absolute;
        left: 4px;
        bottom: 2px;
        font-size: 110%;
        color: white;
        text-shadow: -1px -1px 0 black, 1px -1px 0 black, -1px 1px 0 black, 1px 1px 0 black, 0 0 3px black;
        white-space: nowrap;
    }

    .pea-hover-coords.pea-hover-coords-top-right {
        left: auto;
        bottom: auto;
        right: 4px;
        top: 2px;
    }
    
    .pea-no-graphics-import-span {
        position: absolute;
        top: 10px;
        left: 10px;
    }

    /**
     * The following CSS classes are for the Splitter component in use here
     */
    .strype-PEA-split-theme {
        height: 100%;
    }

    .strype-PEA-split-theme.with-expanded-PEA .splitpanes {
        background-color: $pea-outer-background-color;
    }
    
    .strype-PEA-split-theme .splitpanes--horizontal>.splitpanes__splitter {
        height: 8px !important;
    }

    .strype-PEA-split-theme.tabs-PEA .splitpanes--horizontal>.splitpanes__splitter {
        display: none;
    }

    .strype-PEA-split-theme.tabs-PEA .splitpanes--vertical>.splitpanes__splitter {
        display: none;
    }

    .strype-PEA-split-theme > .splitpanes--vertical > .splitpanes__splitter:before {
        content: "";
        position: absolute;
        height: 100% !important;
        width: 8px !important;
        transform: none !important;
    }   
    
    #pythonGraphicsCanvas {
        top: 0;
        left: 0;
        position: absolute;
        width: 100%;
        height: 100%;
    }
</style>

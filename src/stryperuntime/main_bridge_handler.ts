// This file has the parts of the code which executes on the main thread to handle requests from the Pyodide web worker

import {AsyncStrypePyodideHandlerFunction, CloudFileId, decodeStringToUint8, encodeUint8ToString, isRemoteImage, makeSoundHandle, SpriteHandle, SyncPromiseStrypePyodideHandlerFunction, SyncStrypePyodideWorkerRequest} from "@/stryperuntime/worker_bridge_type";
import {Renderer} from "@/stryperuntime/renderer";
import {SoundManager} from "@/stryperuntime/sound_manager";
import {drawText} from "@/helpers/textDrawing";
import WebFont from "webfontloader";
import {saveAs} from "file-saver";
import {getDateTimeFormatted} from "@/helpers/common";
import {cloudCloseFile, cloudCreate, cloudListDir, cloudLookupFile, cloudOpenFile, cloudReadFile, cloudTruncateFile, cloudWriteFile} from "@/helpers/cloudFileIO";
import {useStore} from "@/store/store";
import { handleTurtle, TurtlePixiHandler } from "@/stryperuntime/turtle_pixi_handler";
import { sInput } from "@/helpers/execPythonCode";
import {getRawFileFromLibraries} from "@/helpers/libraryManager";
import { StrypeSyncTarget } from "@/types/types";

// These are callbacks passed from PythonExecutionArea.vue to do things that are tied to the DOM or wider Strype state.
// This means we don't have to make reference to the PythonExecutionArea component itself.
interface SyncRequestCallbacks {
    getPressedKeys : () => {[key: string]: boolean},
    waitForNextKey : () => Promise<string>,
    loadLibraryAsset : (libraryShortName: string, fileName: string) => Promise<string | undefined>,
    switchToGraphicsTab: (condition: "always" | "ifFirstCallDuringExecute") => void,
    markTurtleDirty: () => void,
    getMouseDetails: () => {x : number, y: number, buttonsPressed: boolean[] },
    consumeLastClickDetails: () => { x: number, y: number, button: number, clickCount: number } | null,
    consumeLastClickedItems: () => SpriteHandle[],
}

// The subset of synchronous requests concerned with files (cloud files, assets, libraries) plus the
// trivial ones -- everything that doesn't need the renderer, sounds, turtle or other UI of a normal
// Run (tests have the same file systems available as a Run), and both handleSyncRequests() and handleTestSyncRequests() below delegate these requests to it.
export const handleFileSyncRequests : SyncPromiseStrypePyodideHandlerFunction = (req) => {
    switch (req.request) {
    case "dummy": {
        return {request: req.request, response: Promise.resolve(true)};
    }
    case "file_lookup": {
        return {request: req.request, response: cloudLookupFile(req.parent, req.name)};
    }
    case "file_listDir": {
        return {request: req.request, response: cloudListDir(req.parent)};
    }
    case "file_open" : {
        return {request: req.request, response: cloudOpenFile(req.id, req.flags)};
    }
    case "file_read": {
        return {request: req.request, response: cloudReadFile(req.id, req.from, req.length, req.filePath).then((arr) => encodeUint8ToString(arr))};
    }
    case "file_write": {
        return {request: req.request, response: cloudWriteFile(req.id, decodeStringToUint8(req.encodedContent),  req.from, req.filePath).then(() => true)};
    }
    case "file_close": {
        return {request: req.request, response: cloudCloseFile(req.id)};
    }
    case "file_truncate": {
        return {request: req.request, response: cloudTruncateFile(req.id, req.size, req.filePath)};
    }
    case "file_createNode": {
        return {request: req.request, response: cloudCreate(req.parent, req.name, req.isDir, req.filePath)};
    }
    case "file_getRoot": {
        return {request: req.request, response: new Promise<CloudFileId>((resolve, reject)  => {
            const loc = useStore().strypeProjectLocation;
            if (!loc || typeof(loc) != "string") {
                reject("Project not saved in cloud, so cannot access cloud files.");
            }
            else {
                resolve({cloudFileId: loc});
            }
        })};
    }
    case "assetFile_fetch": {
        return {request: req.request, response: fetch(req.url).then((resp) => resp.arrayBuffer()).then((arr) => encodeUint8ToString(new Uint8ClampedArray(arr)))};
    }
    case "libraryFile_fetch": {
        return {request: req.request, response: getRawFileFromLibraries([req.libraryURL], req.filename).then((resp) => {
            if (resp?.buffer) {
                return resp?.buffer;
            }
            else {
                throw new Error("Could not fetch file " + req.filename + " from " + req.libraryURL);
            }
        }).then((arr) => encodeUint8ToString(new Uint8ClampedArray(arr)))};
    }
    case "getCurrentCloudName":
        let cloudName = undefined;
        // The following values are directly returned to the user code, so we should NOT modify them in the future
        // to prevent any incompatibility within the older user programs which may have used them...
        switch (useStore().syncTarget) {
        case StrypeSyncTarget.gd:
            cloudName = "Google Drive";
            break;
        case StrypeSyncTarget.od:
            cloudName = "Microsoft OneDrive";
            break;
        case StrypeSyncTarget.gh:
            cloudName = "GitHub";
            break;
        case StrypeSyncTarget.gl:
            cloudName = "GitLab";
            break;
        default:
            break;
        }
        return {request: req.request, response: Promise.resolve(cloudName)};
    default:
        // The rejection is surfaced to the Python code as an error; no response type applies to it:
        return {request: req.request, response: Promise.reject("This request is not supported while running tests: " + req.request)} as ReturnType<SyncPromiseStrypePyodideHandlerFunction>;
    }
};

// Takes the details we need for handling then returns a function which takes a synchronous request and gives back the response in a Promise:
export const handleSyncRequests : (
    renderer : Renderer,
    soundManager : SoundManager,
    turtle: TurtlePixiHandler | null, // Can be null if PixiJS couldn't initialise
    callbacks : SyncRequestCallbacks,
) => SyncPromiseStrypePyodideHandlerFunction = (renderer, soundManager, turtle, callbacks) => (req) => {
    switch (req.request) {
    case "dummy":
        return handleFileSyncRequests(req);
    case "console_input": {
        return {request: req.request, response: sInput()};
    }
    case "loadImage": {
        callbacks.switchToGraphicsTab("ifFirstCallDuringExecute");
        return {request: req.request, response: renderer.loadImage(req.url)};
    }
    case "loadLibraryAsset": {
        return {request: req.request, response: callbacks.loadLibraryAsset(req.libraryShortName, req.fileName)};
    }
    case "makeOffscreenCanvas": {
        callbacks.switchToGraphicsTab("ifFirstCallDuringExecute");
        return {request: req.request, response: Promise.resolve(renderer.makeCanvas(req.width, req.height))};
    }
    case "getPressedKeys": {
        return {request: req.request, response: Promise.resolve(callbacks.getPressedKeys())};
    }
    case "waitForNextKey": {
        return {request: req.request, response: callbacks.waitForNextKey()};
    }
    case "getMouseDetails": {
        return {request: req.request, response: Promise.resolve(callbacks.getMouseDetails())};
    }
    case "consumeLastClickedItems": {
        return {request: req.request, response: Promise.resolve(callbacks.consumeLastClickedItems())};
    }
    case "consumeLastClickDetails": {
        return {request: req.request, response: Promise.resolve(callbacks.consumeLastClickDetails())};
    }
    case "loadSound": {
        return {request: req.request, response: soundManager.loadSound(req.url)};
    }
    case "createEmptyMonoSound": {
        const soundIndex = soundManager.createMonoSound(req.numSamples, req.sampleRate);
        return {request: req.request, response: Promise.resolve({handle: makeSoundHandle(soundIndex), numberOfChannels: 1, numSamples: req.numSamples, sampleRate: req.sampleRate })};
    }
    case "createMonoSound": {
        const bytes = decodeStringToUint8(req.encodedSamples);
        const samples = new Float32Array(bytes.buffer);
        const soundIndex = soundManager.createMonoSoundFromSamples(samples, req.sampleRate);
        return {request: req.request, response: Promise.resolve({handle: makeSoundHandle(soundIndex), numberOfChannels: 1, numSamples: samples.length, sampleRate: req.sampleRate })};
    }
    case "playSoundAndWait": {
        return {request: req.request, response: soundManager.playAudioBuffer(req.sound.handle.handle)?.then(()  => true)};
    }
    case "getMonoSoundSampleValues": {
        return {request: req.request, response: Promise.resolve(Array.from(soundManager.getMonoSamples(req.sound.handle.handle)))};
    }
    case "cloneSound": {
        return {request: req.request, response: soundManager.cloneSound(req.sound.handle.handle, req.toMono).then((cloneIndex) => {
            return {handle: makeSoundHandle(cloneIndex), numberOfChannels: req.toMono ? 1 : req.sound.numberOfChannels, numSamples: req.sound.numSamples, sampleRate : req.sound.sampleRate};
        })};
    }
    case "loadFont": {
        return {
            request: req.request, response: new Promise<boolean>((resolve, reject) => {
                if (req.provider.toLowerCase() != "google") {
                    reject(new Error("Provider " + req.provider + " not supported.  Currently only 'google' is supported."));
                    return;
                }
                WebFont.load({
                    google: {
                        families: [req.fontName],
                    },
                    active: function() {
                        resolve(true);
                    },
                    inactive: function() {
                        reject(new Error("Font failed to load."));
                    },
                });
            }),
        };
    }
    case "canvas_drawText": {
        return {request: req.request, response: Promise.resolve(drawText(renderer.getCanvasContext(req.img.handle), req.text, req.x, req.y, req.fontSize, req.maxWidth, req.maxHeight, req.fontName)) };
    }
    case "canvas_makeCopy": {
        return {request: req.request, response: Promise.resolve(renderer.makeCopy(req.img.handle, req.scale, req.rotate, req.flip)) };
    }
    case "ensureCanvas": {
        if (isRemoteImage(req.img)) {
            // Ideally we'd remove the old Image but we don't actually have a mechanism for that at the moment:
            const img = renderer.getImage(req.img.handle);
            const c = renderer.makeCanvas(img.width, img.height);
            renderer.getCanvasContext(c.handle).drawImage(img, 0, 0);
            return {request: req.request, response: Promise.resolve(c)};
        }
        else {
            return {request: req.request, response: Promise.resolve(req.img)};
        }
    }
    case "canvas_getAllPixelsRGBA": {
        const ctx = renderer.getCanvasContext(req.img.handle);
        return {request: req.request, response: Promise.resolve(encodeUint8ToString(ctx.getImageData(0, 0, req.img.width, req.img.height).data))};
    }
    case "file_lookup":
    case "file_listDir":
    case "file_open":
    case "file_read":
    case "file_write":
    case "file_close":
    case "file_truncate":
    case "file_createNode":
    case "file_getRoot":
    case "assetFile_fetch":
    case "libraryFile_fetch":
    case "getCurrentCloudName":
        return handleFileSyncRequests(req);
    case "turtle": {
        // Assume all turtle interactions require a redraw:
        if (turtle != null) {
            callbacks.markTurtleDirty();
            return {request: req.request, response: handleTurtle(turtle, req.buffer).then(() => true)};
        }
        else {
            // PixiJS failed to initialise, so give an error saying that:
            return {request: req.request, response: Promise.reject("The turtle rendering failed to initialise.  Try refreshing the page or using a different browser.")};
        }
    }
    default:
        // Trick to give a compile-time error if a case is missing above:
        const _exhaustive: never = req;
        return _exhaustive;
    }
};

// Ironically, almost all the "Async" (fire-and-forget) requests are executed synchronously in one step, it's just that we don't need to know the result
// If you pass null to printStdout it's a signal to clear the console
export const handleAsyncRequests : (renderer : Renderer, soundManager : SoundManager, printStdout: (output: string | null, containsInputPrompt: boolean) => void) => AsyncStrypePyodideHandlerFunction = (renderer, soundManager, printStdout) => (req) => {
    switch (req.request) {
    case "console_print": {
        printStdout(req.text, req.containsInputPrompt);
        return undefined;
    }
    case "console_clear": {
        printStdout(null, false);
        return undefined;
    }
    case "canvas_setFill": {
        renderer.getCanvasContext(req.img.handle).fillStyle = req.fill;
        return undefined;
    }
    case "canvas_setStroke": {
        renderer.getCanvasContext(req.img.handle).strokeStyle = req.stroke;
        return undefined;
    }
    case "canvas_drawImagePart": {
        renderer.getCanvasContext(req.dest.handle).drawImage(req.src.handle.handleKind == "Canvas" ? renderer.getCanvas(req.src.handle) : renderer.getImage(req.src.handle), req.sx, req.sy, req.sw, req.sh, req.dx, req.dy, req.sw * req.scale, req.sh * req.scale);
        return undefined;
    }
    case "canvas_clearRect": {
        renderer.getCanvasContext(req.img.handle).clearRect(req.x, req.y, req.width, req.height);
        return undefined;
    }
    case "canvas_fillWhole": {
        renderer.getCanvasContext(req.img.handle).fillRect(0, 0, req.img.width, req.img.height);
        return undefined;
    }
    case "canvas_drawLine": {
        const ctx = renderer.getCanvasContext(req.img.handle);
        ctx.beginPath();
        ctx.moveTo(req.x, req.y);
        ctx.lineTo(req.x2, req.y2);
        ctx.stroke();
        return undefined;
    }
    case "canvas_drawArc": {
        const ctx = renderer.getCanvasContext(req.img.handle);
        ctx.beginPath();
        ctx.ellipse(req.x, req.y, req.width, req.height, 0, req.angleStartRad, req.angleStartRad + req.angleDeltaRad, false);
        ctx.fill();
        ctx.stroke();
        return undefined;
    }
    case "canvas_drawPolygon": {
        const xys = req.xyPairs;
        const ctx = renderer.getCanvasContext(req.img.handle);
        ctx.beginPath();
        // If we move to the last point, we can lineTo the rest and have the right behaviour:
        ctx.moveTo(xys[xys.length - 1][0], xys[xys.length - 1][1]);
        xys.forEach((xy) => {
            ctx.lineTo(xy[0], xy[1]);
        });
        ctx.fill();
        ctx.stroke();
        return undefined;
    }
    case "canvas_drawRoundedRect": {
        const ctx = renderer.getCanvasContext(req.img.handle);
        ctx.beginPath();
        let radii = req.cornerSize;
        if (radii == 0) {
            ctx.rect(req.x, req.y, req.width, req.height);
        }
        else {
            ctx.roundRect(req.x, req.y, req.width, req.height, radii);
        }
        ctx.fill();
        ctx.stroke();
        return;
    }
    case "canvas_drawPixels": {
        renderer.getCanvasContext(req.img.handle).putImageData(new ImageData(decodeStringToUint8(req.pixelRGBA), req.width, req.height), req.x, req.y);
        return undefined;
    }
    case "canvas_downloadPNG": {
        renderer.getCanvas(req.img.handle).convertToBlob().then((blob) => {
            if (blob) {
                saveAs(blob, `${req.filenameStem}_${getDateTimeFormatted(new Date(Date.now()))}.png`);
            }
        });
        return;
    }
    case "startSound": {
        soundManager.playAudioBuffer(req.sound.handle.handle);
        return;
    }
    case "stopSound": {
        soundManager.stopAudioBuffer(req.sound.handle.handle);
        return;
    }
    case "setMonoSoundSampleValues": {
        const bytes = decodeStringToUint8(req.encodedSamples);
        const samples = new Float32Array(bytes.buffer);
        soundManager.setMonoSoundSampleValues(req.sound.handle.handle, samples);
        return;
    }
    case "downloadWAV": {
        soundManager.downloadWAV(req.sound.handle.handle, req.filenameStem);
        return;
    }
    default:
        // Trick to give a compile-time error if a case is missing above:
        const _exhaustive: never = req;
        return _exhaustive;
    }
};

// The requests which the graphics API can make while running tests, besides the file ones.  Anything else
// that isn't about files (console input, sounds, turtle) is not supported there:
const graphicsRequestsInTests = new Set<SyncStrypePyodideWorkerRequest["request"]>([
    "loadImage", "loadLibraryAsset", "loadFont", "makeOffscreenCanvas", "ensureCanvas", "canvas_getAllPixelsRGBA",
    "canvas_drawText", "canvas_makeCopy", "getPressedKeys", "waitForNextKey", "getMouseDetails",
    "consumeLastClickDetails", "consumeLastClickedItems",
]);

// As handleSyncRequests(), but for running tests: images and canvases work as in a Run, but nothing is shown
// and there is no input, so no key is ever pressed and the mouse is never clicked or moved.  The renderer
// should be a fresh one, not the one which draws the graphics area.
export const handleTestSyncRequests : (
    renderer : Renderer,
    loadLibraryAsset : SyncRequestCallbacks["loadLibraryAsset"],
) => SyncPromiseStrypePyodideHandlerFunction = (renderer, loadLibraryAsset) => {
    // The sound manager and turtle are never reached, as their requests aren't in graphicsRequestsInTests:
    const handleGraphics = handleSyncRequests(renderer, null as unknown as SoundManager, null, {
        loadLibraryAsset,
        getPressedKeys: () => ({}),
        // Waiting for a key would wait forever, so fail the test instead:
        waitForNextKey: () => Promise.reject("get_key() cannot be used in tests, as no key is ever pressed."),
        // What a Run reports before the mouse has first been over the graphics area:
        getMouseDetails: () => ({x: 0, y: 0, buttonsPressed: [false, false, false]}),
        consumeLastClickDetails: () => null,
        consumeLastClickedItems: () => [],
        switchToGraphicsTab: () => {},
        markTurtleDirty: () => {},
    });
    return (req) => graphicsRequestsInTests.has(req.request) ? handleGraphics(req) : handleFileSyncRequests(req);
};

// As handleAsyncRequests(), but for running tests, where the only requests acted upon are those which draw on images:
export const handleTestAsyncRequests : (renderer : Renderer) => AsyncStrypePyodideHandlerFunction = (renderer) => {
    // None of the drawing requests use the sound manager or print anything:
    const handle = handleAsyncRequests(renderer, null as unknown as SoundManager, () => {});
    return (req) => (req.request.startsWith("canvas_") && req.request != "canvas_downloadPNG") ? handle(req) : undefined;
};

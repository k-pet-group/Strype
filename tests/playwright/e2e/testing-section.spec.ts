import { test, expect, Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { loadContent, save } from "../support/loading-saving";
import { checkFrameXorTextCursor, clearDefaultProject, doPagePaste, enterTestingSection, pressFrameShortcut, switchToTestingFromMain, typeIndividually, waitForEditorSettled } from "../support/editor";
import { checkFrameErrorCount } from "../support/execution";
import { setupStrypeTest } from "../support/general";

test.beforeEach(async ({ page, browserName }, testInfo) => {
    // Pyodide readiness (including pytest, which is loaded on the first test run) can be slow
    // under CI worker contention -- see console-execution.spec.ts for the same reasoning:
    await setupStrypeTest(page, browserName, testInfo, {timeoutMs: 180000});
});

// The heading of the third section, which is a pair of tabs, "My code" and "Test code", and the Run button:
function heading(page: Page) {
    return page.locator("#frameContainer_-3 .frame-container-header");
}

function mainTab(page: Page) {
    return heading(page).locator("[data-tab='main']");
}

function testsTab(page: Page) {
    return heading(page).locator("[data-tab='tests']");
}

// Whichever of the two tabs is selected (that is, whose section is showing)
function selectedTab(page: Page) {
    return heading(page).locator(".frame-container-tab-selected");
}

function runButton(page: Page) {
    return page.locator("#runButton");
}

// From elsewhere in the editor (e.g. after editing the definitions), get the frame cursor back to the top of
// My code by clicking just inside the bottom edge of its last frame and then pressing Home:
async function goToTopOfMainCode(page: Page): Promise<void> {
    const lastMainFrameBox = await page.locator("#frameContainer_-3 > .container-frames .frame-div").last().boundingBox();
    if (!lastMainFrameBox) {
        throw new Error("No frame in My code to click");
    }
    await page.mouse.click(lastMainFrameBox.x + 3, lastMainFrameBox.y + lastMainFrameBox.height - 2);
    await waitForEditorSettled(page);
    await page.keyboard.press("Home");
    await waitForEditorSettled(page);
}

// The gap between the selected tab and the box of code below it, for whichever of My code/Testing is showing
async function gapBelowHeading(page: Page, containerId: string): Promise<number> {
    const headingBox = await selectedTab(page).boundingBox();
    const codeBox = await page.locator(`${containerId} .container-frames`).boundingBox();
    if (!headingBox || !codeBox) {
        throw new Error("Could not measure the heading or the code below it");
    }
    return codeBox.y - (headingBox.y + headingBox.height);
}

test.describe("Testing section", () => {
    test("Clicking the My code and Test code tabs switches between My code and Test code", async ({page}) => {
        const testsContainer = page.locator("#frameContainer_-4");
        const mainFrames = page.locator("#frameContainer_-3 .container-frames");
        await expect(selectedTab(page)).toHaveText("My code");
        await expect(mainFrames).toBeVisible();
        // Only one of the two is ever showing, and there is no separate Test code heading:
        await expect(testsContainer).toBeHidden();
        await expect(runButton(page)).toHaveText(/^\s*Run$/, {timeout: 120000});

        const visibleFrameCursors = page.locator(".caret:not(.invisible)");
        const gapInMainCode = await gapBelowHeading(page, "#frameContainer_-3");

        // Two tabs, My code on the left, the selected one in bold:
        await expect(mainTab(page)).toHaveText("My code");
        await expect(testsTab(page)).toHaveText("Test code");
        const mainTabBox = await mainTab(page).boundingBox();
        const testsTabBox = await testsTab(page).boundingBox();
        if (!mainTabBox || !testsTabBox) {
            throw new Error("Could not measure the tabs");
        }
        expect(testsTabBox.x).toBeGreaterThanOrEqual(mainTabBox.x + mainTabBox.width);
        await expect(mainTab(page)).toHaveCSS("font-weight", "600");
        await expect(testsTab(page)).toHaveCSS("font-weight", "400");
        await expect(testsTab(page)).toHaveClass(/frame-container-tab-clickable/);
        await expect(mainTab(page)).not.toHaveClass(/frame-container-tab-clickable/);

        // The tab that isn't selected has a tooltip with the keyboard shortcut to switch to it (Option+T on a Mac, Alt+T otherwise):
        const shortcutHint = (await page.evaluate(() => navigator.platform)).includes("Mac") ? "Option+T" : "Alt+T";
        await expect(testsTab(page)).toHaveAttribute("title", "Switch to Test code (" + shortcutHint + ")");
        await expect(mainTab(page)).not.toHaveAttribute("title", /.+/);

        // Clicking the other tab switches, and puts the frame cursor at the top of the section now showing:
        await testsTab(page).click();
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("Test code");
        await expect(testsTab(page)).toHaveCSS("font-weight", "600");
        await expect(mainTab(page)).toHaveCSS("font-weight", "400");
        await expect(visibleFrameCursors).toHaveCount(1);
        await expect(page.locator("#frameContainer_-4 .caret:not(.invisible)")).toHaveCount(1);
        await expect(testsContainer).toBeVisible();
        await expect(mainFrames).toBeHidden();
        await expect(page.locator(".frame-container-header")).toHaveCount(3);
        // The test code sits under its tabs with the same spacing as the main code does:
        expect(await gapBelowHeading(page, "#frameContainer_-4")).toBeCloseTo(gapInMainCode, 0);
        await expect(runButton(page)).toHaveText(/^\s*Run tests$/);
        // Now it is the other way round:
        await expect(mainTab(page)).toHaveAttribute("title", "Switch to My code (" + shortcutHint + ")");
        await expect(testsTab(page)).not.toHaveAttribute("title", /.+/);

        // Clicking the selected tab does nothing:
        await testsTab(page).click();
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("Test code");
        await expect(testsContainer).toBeVisible();

        await mainTab(page).click();
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("My code");
        await expect(mainFrames).toBeVisible();
        await expect(testsContainer).toBeHidden();
        await expect(runButton(page)).toHaveText(/^\s*Run$/);
        await expect(visibleFrameCursors).toHaveCount(1);
        await expect(page.locator("#frameContainer_-3 .caret:not(.invisible)")).toHaveCount(1);
    });

    test("The code box under the tabs is square at its top-left corner only", async ({page}) => {
        // Both of the sections (the tests one is in #frameContainer_-4), whichever tab is selected:
        for (const [tab, containerId] of [[mainTab(page), "frameContainer_-3"], [testsTab(page), "frameContainer_-4"]] as const) {
            await tab.click();
            const radii = await page.locator(`#${containerId} > .container-frames`).evaluate((el) => {
                const cs = getComputedStyle(el);
                return [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomLeftRadius, cs.borderBottomRightRadius];
            });
            expect(radii).toEqual(["0px", "8px", "8px", "8px"]);
        }
    });

    test("Alt+T switches between My code and Test code when the frame cursor is focused", async ({page}) => {
        const visibleFrameCursors = page.locator(".caret:not(.invisible)");
        await expect(selectedTab(page)).toHaveText("My code");
        await expect(runButton(page)).toBeEnabled({timeout: 120000});

        await page.keyboard.press("Alt+t");
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("Test code");
        await expect(page.locator("#frameContainer_-4")).toBeVisible();
        // The frame cursor goes to the top of the section now showing:
        await expect(page.locator("#frameContainer_-4 .caret:not(.invisible)")).toHaveCount(1);
        await expect(visibleFrameCursors).toHaveCount(1);

        await page.keyboard.press("Alt+t");
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("My code");
        await expect(page.locator("#frameContainer_-3 .caret:not(.invisible)")).toHaveCount(1);
        await expect(visibleFrameCursors).toHaveCount(1);

        // Other combinations with T don't do it:
        await page.keyboard.press("Alt+Shift+t");
        await page.keyboard.press("Control+Alt+t");
        await page.keyboard.press("t");
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("My code");
    });

    test("Alt+T does nothing while a slot is being edited", async ({page}) => {
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        // Start editing the argument of print in My code:
        await page.locator("#frameContainer_-3 .label-slot-input", {hasText: /^myString$/}).last().click();
        await waitForEditorSettled(page);
        // (The click puts the cursor part-way through the text, so go to the start first, then select it all:)
        await page.keyboard.press("Home");
        await page.keyboard.press("Shift+End");
        await waitForEditorSettled(page);
        const selectedText = () => page.evaluate(() => (document.getSelection()?.toString() ?? ""));
        expect(await selectedText()).toContain("myString");

        await page.keyboard.press("Alt+t");
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("My code");
        // Still editing the slot, with its text selected:
        expect(await selectedText()).toContain("myString");
    });

    test("Alt+T does nothing while a program is running", async ({page}) => {
        await loadContent(page, `#(=> Strype:1:std
#(=> Section:Imports
#(=> Section:Definitions
#(=> Section:Main
while True  :
#(=> Section:End
`);
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();
        await expect(runButton(page)).toHaveText(/Stop$/, {timeout: 120000});
        await page.keyboard.press("Alt+t");
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("My code");
        await expect(runButton(page)).toHaveText(/Stop$/);

        // Once stopped, it works again:
        await runButton(page).click();
        await expect(runButton(page)).toHaveText(/^\s*Run$/, {timeout: 120000});
        await page.keyboard.press("Alt+t");
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("Test code");
    });

    test("Left arrow at the top of My code or Test code switches to the other", async ({page}) => {
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        // (The frame cursor starts at the top of My code)
        await page.keyboard.press("ArrowLeft");
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("Test code");
        await expect(page.locator("#frameContainer_-4 .caret:not(.invisible)")).toHaveCount(1);

        // And likewise at the top of Test code:
        await page.keyboard.press("ArrowLeft");
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("My code");
        await expect(page.locator("#frameContainer_-3 .caret:not(.invisible)")).toHaveCount(1);

        // With Shift it is not the plain left arrow, so it doesn't switch:
        await page.keyboard.press("Shift+ArrowLeft");
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("My code");
    });

    test("Left arrow elsewhere than the top of the section doesn't switch", async ({page}) => {
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        // Down below the first frame of My code, the left arrow goes to the frame above, as always:
        await page.keyboard.press("ArrowDown");
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowLeft");
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("My code");

        // Likewise in Test code, in the starter test function's body, below the top of the section:
        await testsTab(page).click();
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown");
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowLeft");
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toHaveText("Test code");
    });

    test("The Run button runs the tests while Testing is showing, and the program while My code is", async ({page}) => {
        const consoleLoc = page.locator("#peaConsole");
        await switchToTestingFromMain(page);
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();
        await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toContain("1 passed, 0 failed");
        await expect(runButton(page)).toHaveText(/^\s*Run tests$/, {timeout: 120000});

        // Switch back to My code and run the program, which also clears the console:
        await mainTab(page).click();
        await waitForEditorSettled(page);
        await expect(runButton(page)).toHaveText(/^\s*Run$/);
        await runButton(page).click();
        await expect(consoleLoc).toHaveValue("Hello from Strype\n", {timeout: 120000});
    });

    test("A project with no tests says so", async ({page}) => {
        await loadContent(page, `#(=> Strype:1:std
#(=> Section:Imports
#(=> Section:Definitions
#(=> Section:Main
print("hello") 
#(=> Section:End
`);
        await switchToTestingFromMain(page);
        await expect(page.locator("#frameContainer_-4 .frame-div")).toHaveCount(0);
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();
        await expect.poll(async () => await page.locator("#peaConsole").inputValue(), {timeout: 120000}).toBe("Running tests...\nNo tests found in the Test code section.\n");
        // No overall outcome is shown, as there were no tests:
        await expect(page.locator(".pea-test-outcome-icon")).toHaveCount(0);
    });

    test("Running the tests clears the console first, and each run reports its results afresh", async ({page}) => {
        await switchToTestingFromMain(page);
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();
        const consoleLoc = page.locator("#peaConsole");
        await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toMatch(/^Running tests\.\.\.\n1 passed, 0 failed\n$/);
        await checkFrameErrorCount(page, 0);

        // A second run clears the console first, as a normal Run does, rather than appending:
        await expect(runButton(page)).toHaveText(/^\s*Run tests$/, {timeout: 120000});
        await runButton(page).click();
        await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toMatch(/^Running tests\.\.\.\n1 passed, 0 failed\n$/);
    });

    test("What a test prints is shown in the console only if it fails", async ({page}) => {
        await loadContent(page, `#(=> Strype:1:std
#(=> Section:Imports
import sys 
#(=> Section:Definitions
#(=> Section:Main
print("hi") 
#(=> Section:Testing
def test_passes ( ) :
    print("from the passing test") 
    print("error from the passing test",file=sys.stderr) 
def test_fails ( ) :
    print("error from the failing test",file=sys.stderr) 
    print("from the failing test",end="") 
    assert 1 > 2 
#(=> Section:End
`);
        await goToTopOfMainCode(page);
        await switchToTestingFromMain(page);
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();
        const consoleLoc = page.locator("#peaConsole");
        await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toContain("1 passed, 1 failed");
        const consoleContent = await consoleLoc.inputValue();
        expect(consoleContent).toMatch(/FAILED test_fails:\n[^]*\nPrinted output:\nfrom the failing test\nerror from the failing test\n$/);
        expect(consoleContent).not.toContain("from the passing test");
    });

    test("Trying to read input in a test gives a helpful error, highlighting where it was tried", async ({page}) => {
        await loadContent(page, `#(=> Strype:1:std
#(=> Section:Imports
import sys 
#(=> Section:Definitions
def ask_name ( ) :
    return input("Name?") 
#(=> Section:Main
print("hi") 
#(=> Section:Testing
def test_input ( ) :
    ask_name() 
def test_readline ( ) :
    sys.stdin.readline() 
def test_read ( ) :
    sys.stdin.read() 
def test_readlines ( ) :
    sys.stdin.readlines() 
def test_iterate ( ) :
    for line  in sys.stdin :
        pass
#(=> Section:End
`);
        await goToTopOfMainCode(page);
        await switchToTestingFromMain(page);
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();
        const consoleLoc = page.locator("#peaConsole");
        await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toContain("0 passed, 5 failed");
        const consoleContent = await consoleLoc.inputValue();
        expect(consoleContent.match(/\nE +OSError: Tests can't ask for keyboard input: input\(\) and sys\.stdin aren't available while testing\.\n/g)).toHaveLength(5);
        expect(consoleContent).not.toContain("pytest");

        // One error each, on the frame which tried to read: for input() that is in the function in the Definitions
        // which the test calls, not the call in the test itself:
        await checkFrameErrorCount(page, 5);
        await expect(page.locator("#frameContainer_-2 .err-icon:visible")).toHaveCount(1);
        await expect(page.locator("#frameContainer_-4 .err-icon:visible")).toHaveCount(4);
    });

    test("Test functions show a tick or a cross after a run, and a failed assert shows a cross", async ({page}) => {
        // A wide window, so that the Run tests button's outcome badge has room to show its "Pass"/"Fail" text too (when narrow, just its tick or cross is shown):
        await page.setViewportSize({width: 1800, height: 900});
        await loadContent(page, `#(=> Strype:1:std
#(=> Section:Imports
#(=> Section:Definitions
#(=> Section:Main
print("hi") 
#(=> Section:Testing
def test_passes ( ) :
    assert 1 < 2 
def test_fails ( ) :
    assert 1 > 2 
def test_errors ( ) :
    assert undefined_name 
#(=> Section:End
`);
        const testFunctions = page.locator("#frameContainer_-4 .frame-div[data-frameType='funcdef']");
        const asserts = page.locator("#frameContainer_-4 .frame-div[data-frameType='assert']");
        await expect(testFunctions).toHaveCount(3);
        // Nothing is shown before the tests have been run:
        await expect(page.locator(".test-outcome-badge")).toHaveCount(0);

        await goToTopOfMainCode(page);
        await switchToTestingFromMain(page);
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();
        await expect.poll(async () => await page.locator("#peaConsole").inputValue(), {timeout: 120000}).toContain("1 passed, 2 failed");

        // A "Pass" or "Fail" badge with a tick or cross (drawn as an SVG, as in the overall outcome) in the header of each test function,
        // with a green or red background and white text:
        const outcomeIcon = (index: number) => testFunctions.nth(index).locator(".test-outcome-badge").first();
        await expect(outcomeIcon(0)).toHaveText("Pass");
        await expect(outcomeIcon(0).locator("svg.test-outcome-icon")).toHaveCount(1);
        await expect(outcomeIcon(0)).toHaveClass(/test-outcome-passed/);
        await expect(outcomeIcon(0)).toHaveCSS("background-color", "rgb(42, 138, 58)");
        await expect(outcomeIcon(0)).toHaveCSS("color", "rgb(255, 255, 255)");
        await expect(outcomeIcon(1)).toHaveText("Fail");
        await expect(outcomeIcon(1).locator("svg.test-outcome-icon")).toHaveCount(1);
        await expect(outcomeIcon(1)).toHaveClass(/test-outcome-failed/);
        await expect(outcomeIcon(1)).toHaveCSS("background-color", "rgb(201, 76, 76)");
        await expect(outcomeIcon(1)).toHaveCSS("color", "rgb(255, 255, 255)");
        await expect(outcomeIcon(2)).toHaveText("Fail");
        await expect(outcomeIcon(2)).toHaveClass(/test-outcome-failed/);
        // The badge is a rounded box:
        expect(parseFloat(await outcomeIcon(0).evaluate((el) => getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThan(3);

        // The overall outcome of the run (some tests failed) is shown to the left of the Run tests button, when there's room:
        const overallSlot = page.locator(".pea-test-outcome-slot");
        const overallIcon = overallSlot.locator(".pea-test-outcome-icon");
        const overallText = overallSlot.locator(".pea-test-outcome-text");
        await expect(overallText).toHaveText("Fail");
        await expect(overallIcon.locator("svg path")).toHaveAttribute("d", /M8 2 L2 8/); // the cross (a tick would be a different path)
        await expect(overallSlot).toHaveClass(/pea-test-outcome-failed/);
        await expect(overallIcon).toHaveCSS("background-color", "rgb(201, 76, 76)");
        expect(await overallIcon.evaluate((icon, button) => icon.getBoundingClientRect().right <= button.getBoundingClientRect().left, await runButton(page).elementHandle())).toBe(true);

        // A failed assert statement is marked with a cross, whereas an error from evaluating it (the NameError) keeps the triangle:
        await expect(asserts.nth(0).locator(".err-icon")).toHaveCount(0);
        await expect(asserts.nth(1).locator(".err-icon")).toHaveClass(/fa-times/);
        await expect(asserts.nth(1).locator(".err-icon")).not.toHaveClass(/fa-exclamation-triangle/);
        await expect(asserts.nth(2).locator(".err-icon")).toHaveClass(/fa-exclamation-triangle/);
        await expect(asserts.nth(2).locator(".err-icon")).not.toHaveClass(/fa-times/);

        // Editing the code makes the outcomes out of date, which greys them out:
        await asserts.nth(0).locator(".label-slot-input", {hasText: /^2$/}).click();
        await page.keyboard.type("0");
        await page.keyboard.press("ArrowDown");
        await waitForEditorSettled(page);
        await expect(outcomeIcon(0)).toHaveClass(/test-outcome-stale/);
        await expect(outcomeIcon(1)).toHaveClass(/test-outcome-stale/);
        await expect(outcomeIcon(0)).not.toHaveClass(/test-outcome-passed/);
        await expect(overallSlot).toHaveClass(/pea-test-outcome-stale/);
        await expect(overallIcon).toHaveCSS("background-color", "rgb(112, 110, 110)");

        // In a narrow window there is only room for the icon, which keeps its width and fills the height of the slot, so that
        // no part of the word, wrapped out of view, is seen beneath it. (Narrow enough that the word doesn't fit even
        // once the PEA's tab headers have dropped their labels to save room, whatever the platform's fonts.)
        const iconWidthWhenWide = (await overallIcon.boundingBox())?.width;
        await page.setViewportSize({width: 750, height: 900});
        await expect.poll(async () => await overallText.evaluate((text) => text.getBoundingClientRect().top >= (text.parentElement?.getBoundingClientRect().bottom ?? 0) - 0.5)).toBe(true);
        expect(await overallIcon.evaluate((icon) => Math.abs(icon.getBoundingClientRect().height - (icon.parentElement?.getBoundingClientRect().height ?? -1)) < 0.5)).toBe(true);
        expect(Math.abs(((await overallIcon.boundingBox())?.width ?? 0) - (iconWidthWhenWide ?? -1))).toBeLessThan(0.5);
    });

    test("The Testing Your Functions demo project opens showing its tests, which pass, and its program runs", async ({page}) => {
        await loadContent(page, readFileSync("public/demos/console/testing_example.spy", "utf8"));
        const consoleLoc = page.locator("#peaConsole");
        // It was saved with the Testing code showing, so that's how it opens (with the cursor in it):
        await expect(selectedTab(page)).toContainText("Test code");
        await expect(page.locator("#frameContainer_-4")).toBeVisible();
        await expect(page.locator("#frameContainer_-3 > .container-frames")).toBeHidden();
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await expect(runButton(page)).toHaveText(/Run tests$/);
        await runButton(page).click();
        await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toMatch(/^Running tests\.\.\.\n4 passed, 0 failed\n$/);
        await checkFrameErrorCount(page, 0);

        // And the program in My code uses the functions (clicking its tab switches to it):
        await mainTab(page).click();
        await waitForEditorSettled(page);
        await expect(runButton(page)).toHaveText(/^\s*Run$/);
        await runButton(page).click();
        await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toContain("fun is testing");
        expect(await consoleLoc.inputValue()).toContain("9 is not prime");
    });

    test("A project saved with My code showing has no Testing header", async ({page}) => {
        expect(readFileSync(await save(page, true), "utf8")).not.toContain("testingShowing");
    });

    test("A project saved with the Testing code showing has a header saying so", async ({page}) => {
        await switchToTestingFromMain(page);
        await expect(selectedTab(page)).toContainText("Test code");
        const saved = readFileSync(await save(page, true), "utf8").replace(/\r\n/g, "\n");
        expect(saved).toContain("\n#(=> testingShowing:true\n");
    });

    test("A project with the Testing header opens showing the Testing code, and one without it opens showing My code", async ({page}) => {
        const spyWithTestingShowing = `#(=> Strype:1:std
#(=> testingShowing:true
#(=> Section:Imports
#(=> Section:Definitions
#(=> Section:Main
print("hi") 
#(=> Section:Testing
def test_a ( ) :
    assert 1 < 2 
#(=> Section:End
`;
        // A project with the header opens showing the Testing code, with the cursor at the top of it...
        await loadContent(page, spyWithTestingShowing);
        await expect(selectedTab(page)).toContainText("Test code");
        await expect(page.locator("#frameContainer_-4")).toBeVisible();
        await expect(page.locator("#caret_caretBody_-4")).not.toHaveClass(/invisible/);
        await expect(runButton(page)).toHaveText(/Run tests$/, {timeout: 120000});
        // ...so a frame added there goes into it:
        await pressFrameShortcut(page, "s");
        await waitForEditorSettled(page);
        await expect(page.locator("#frameContainer_-4 .frame-div[data-frameType='funcdef']")).toHaveCount(2);

        // And one without the header opens showing My code again:
        await loadContent(page, spyWithTestingShowing.replace("#(=> testingShowing:true\n", ""));
        await expect(selectedTab(page)).toContainText("My code");
        await expect(page.locator("#frameContainer_-4")).toBeHidden();
    });

    test("Switching with frames selected cancels the selection and puts the cursor in the new section", async ({page}) => {
        // Select the two frames in My code with the keyboard (the cursor starts at the top of My code):
        await page.keyboard.press("Shift+ArrowDown");
        await page.keyboard.press("Shift+ArrowDown");
        await waitForEditorSettled(page);
        const selectedFrames = page.locator("#frameContainer_-3 .frame-div.selected, #frameContainer_-3 .selected .frame-div");
        await expect(selectedFrames.first()).toBeVisible();

        await testsTab(page).click();
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toContainText("Test code");
        await expect(page.locator(".selected")).toHaveCount(0);
        await expect(page.locator("#frameContainer_-4 .caret:not(.invisible)")).toHaveCount(1);
        // Back in My code, the frames are still not selected, and the cursor is at the top of it:
        await mainTab(page).click();
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toContainText("My code");
        await expect(page.locator(".selected")).toHaveCount(0);
        await expect(page.locator("#frameContainer_-3 .caret:not(.invisible)")).toHaveCount(1);
    });

    test("Switching with text selected in a slot cancels the selection and puts the cursor in the new section", async ({page}) => {
        // Select the text of the argument to print in My code ("myString"):
        const slot = page.locator("#frameContainer_-3 .label-slot-input", {hasText: /^myString$/}).last();
        await slot.click();
        await waitForEditorSettled(page);
        // (The click puts the cursor part-way through the text, so go to the start first:)
        await page.keyboard.press("Home");
        await page.keyboard.press("Shift+End");
        await waitForEditorSettled(page);
        expect(await page.evaluate(() => (document.getSelection()?.toString() ?? ""))).toContain("myString");

        await testsTab(page).click();
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toContainText("Test code");
        // No text is selected any more, and no slot is being edited:
        expect(await page.evaluate(() => (document.getSelection()?.toString() ?? ""))).toEqual("");
        expect(await page.evaluate(() => document.activeElement?.classList.contains("label-slot-input") ?? false)).toBe(false);
        await expect(page.locator("#frameContainer_-4 .caret:not(.invisible)")).toHaveCount(1);
    });

    test("The tabs can't be clicked while a program is running", async ({page}) => {
        await loadContent(page, `#(=> Strype:1:std
#(=> Section:Imports
#(=> Section:Definitions
#(=> Section:Main
while True  :
#(=> Section:End
`);
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();
        await expect(runButton(page)).toHaveText(/Stop$/, {timeout: 120000});

        // Clicking the other tab does nothing while it runs, and the tab doesn't look clickable:
        await expect(testsTab(page)).not.toHaveClass(/frame-container-tab-clickable/);
        await testsTab(page).click();
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toContainText("My code");
        await expect(runButton(page)).toHaveText(/Stop$/);

        // Once stopped, it works again:
        await runButton(page).click();
        await expect(runButton(page)).toHaveText(/^\s*Run$/, {timeout: 120000});
        await expect(testsTab(page)).toHaveClass(/frame-container-tab-clickable/);
        await testsTab(page).click();
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toContainText("Test code");
    });

    test("pytest is imported for the tests automatically, so pytest.raises works without an import", async ({page}) => {
        await loadContent(page, `#(=> Strype:1:std
#(=> Section:Imports
#(=> Section:Definitions
#(=> Section:Main
print("hi") 
#(=> Section:Testing
def test_raises ( ) :
    with pytest.raises(ZeroDivisionError)  as error  :
        result  = 1 / 0 
#(=> Section:End
`);
        await goToTopOfMainCode(page);
        await switchToTestingFromMain(page);
        // The editor doesn't flag pytest as unknown:
        await checkFrameErrorCount(page, 0);
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();
        await expect.poll(async () => await page.locator("#peaConsole").inputValue(), {timeout: 120000}).toMatch(/^Running tests\.\.\.\n1 passed, 0 failed\n$/);
        await checkFrameErrorCount(page, 0);
    });

    test("Pasting Python with test functions at the Testing section puts them there, and an assert can't be pasted into an ordinary function", async ({page}) => {
        await enterTestingSection(page);
        await doPagePaste(page, "def test_pasted():\n    assert 1 < 2\n");
        await expect(page.locator("#frameContainer_-4 .frame-div[data-frameType='funcdef']")).toHaveCount(2);
        await expect(page.locator("#frameContainer_-4 .frame-div[data-frameType='assert']")).toHaveCount(1);
        await expect(page.locator("#frameContainer_-2 .frame-div")).toHaveCount(0);
        // The tests have the new function:
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();
        await expect.poll(async () => await page.locator("#peaConsole").inputValue(), {timeout: 120000}).toContain("2 passed, 0 failed");

        // An assert doesn't go in an ordinary function in Definitions (the paste is refused). Clicking the heading
        // goes back to the top of My code, and one step up from there is Definitions:
        await mainTab(page).click();
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toContainText("My code");
        await page.keyboard.press("ArrowUp");
        await waitForEditorSettled(page);
        await doPagePaste(page, "def helper():\n    assert 1 < 2\n");
        await waitForEditorSettled(page);
        await expect(page.locator("#frameContainer_-2 .frame-div")).toHaveCount(0);
        await expect(page.locator(".frame-div[data-frameType='assert']")).toHaveCount(1);
    });

    test("A frame that moves to My code from another section switches from Testing to My code", async ({page}) => {
        // Typing "while " in Definitions turns the frame into a while loop, which is moved to My code:
        await goToTopOfMainCode(page);
        await switchToTestingFromMain(page);
        await expect(selectedTab(page)).toContainText("Test code");
        await page.keyboard.press("ArrowUp"); // up from the top of Testing to Definitions
        await waitForEditorSettled(page);
        await page.keyboard.type("x");
        await waitForEditorSettled(page);
        await expect(page.locator("#frameContainer_-2 .frame-div[data-frameType='funccall']")).toHaveCount(1);
        await page.keyboard.press("Backspace");
        await page.keyboard.type("while ");
        await page.keyboard.type("True");
        await waitForEditorSettled(page);
        const mainWhile = page.locator("#frameContainer_-3 .frame-div[data-frameType='while']");
        await expect(mainWhile).toHaveCount(1);
        // My code is now showing, with its tab selected, and the moved frame can be seen:
        await expect(selectedTab(page)).toContainText("My code");
        await expect(testsTab(page)).not.toHaveClass(/frame-container-tab-selected/);
        await expect(page.locator("#frameContainer_-3 .container-frames")).toBeVisible();
        await expect(page.locator("#frameContainer_-4")).toBeHidden();
        await expect(mainWhile).toBeVisible();

        // Likewise, pasting statements for My code while the cursor is in Definitions, with Testing showing:
        await goToTopOfMainCode(page);
        await switchToTestingFromMain(page);
        await expect(selectedTab(page)).toContainText("Test code");
        await page.keyboard.press("ArrowUp");
        await waitForEditorSettled(page);
        await doPagePaste(page, "for i in range(3):\n    print(i)\n");
        await expect(page.locator("#frameContainer_-3 .frame-div[data-frameType='for']")).toHaveCount(1);
        await expect(selectedTab(page)).toContainText("My code");
        await expect(page.locator("#frameContainer_-4")).toBeHidden();
    });

    test("Typing assert outside a test function moves it into a new test function in the Testing section", async ({page}) => {
        const testFunctions = page.locator("#frameContainer_-4 .frame-div[data-frameType='funcdef']");
        const functionName = (index: number) => testFunctions.nth(index).locator(".label-slot-input").first();
        await goToTopOfMainCode(page);
        await page.keyboard.type("x");
        await waitForEditorSettled(page);
        await page.keyboard.press("Backspace");
        await page.keyboard.type("assert ");
        // Typing the keyword moves the frame into the new test function, so let that finish before typing the condition:
        await waitForEditorSettled(page);
        await typeIndividually(page, "1 == 1");
        await waitForEditorSettled(page);

        // Testing is now showing, with a new test function at the top (above the starter one), holding the assert:
        await expect(selectedTab(page)).toContainText("Test code");
        await expect(page.locator("#frameContainer_-3 .frame-div[data-frameType='assert']")).toHaveCount(0);
        await expect(testFunctions).toHaveCount(2);
        await expect(functionName(0)).toHaveText("test_1");
        const newAssert = testFunctions.nth(0).locator(".frame-div[data-frameType='assert']");
        await expect(newAssert).toHaveCount(1);
        await expect(newAssert).toBeVisible();
        await expect(newAssert).toContainText(/1\s*==\s*1/);

        // Again, from My code: the next name is used (test_2), also at the top:
        await mainTab(page).click();
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toContainText("My code");
        await goToTopOfMainCode(page);
        await page.keyboard.type("x");
        await waitForEditorSettled(page);
        await page.keyboard.press("Backspace");
        await page.keyboard.type("assert ");
        // Typing the keyword moves the frame into the new test function, so let that finish before typing the condition:
        await waitForEditorSettled(page);
        await typeIndividually(page, "2 == 2");
        await waitForEditorSettled(page);
        await expect(selectedTab(page)).toContainText("Test code");
        await expect(testFunctions).toHaveCount(3);
        await expect(functionName(0)).toHaveText("test_2");
        await expect(functionName(1)).toHaveText("test_1");

        // Typed inside a test function, it just converts there:
        await page.keyboard.press("Escape");
        await expect(testFunctions.nth(0).locator(".frame-div[data-frameType='assert']")).toHaveCount(1);
        await expect(testFunctions).toHaveCount(3);
    });

    test("The frame commands pane offers a new test function in the Testing section only", async ({page}) => {
        // In My code, there is no test function command:
        await page.keyboard.press("Tab");
        await expect(page.locator("#addFramePanel .frame-cmd-container", {hasText: "function"}).first()).toBeVisible();
        await expect(page.locator("#addFramePanel .frame-cmd-container", {hasText: "test function"})).toHaveCount(0);
        await page.keyboard.press("Escape");

        // In Testing, it is there, and clicking it adds a function named test_ with the cursor after the name:
        await enterTestingSection(page);
        await page.keyboard.press("Tab");
        const testFunctionCommand = page.locator("#addFramePanel .frame-cmd-container", {hasText: "test function"});
        await expect(testFunctionCommand).toBeVisible();
        await testFunctionCommand.click();
        await waitForEditorSettled(page);
        const newFunction = page.locator("#frameContainer_-4 .frame-div[data-frameType='funcdef']");
        // (It goes at the top of the Testing section, above the default test function:)
        await expect(newFunction).toHaveCount(2);
        await expect(newFunction.first().locator(".label-slot-input").first()).toHaveText("test_");
        await page.keyboard.type("clicked");
        await waitForEditorSettled(page);
        await expect(newFunction.first().locator(".label-slot-input").first()).toHaveText("test_clicked");
    });

    test("Stopping a run of tests that doesn't finish works", async ({page}) => {
        await loadContent(page, `#(=> Strype:1:std
#(=> Section:Imports
#(=> Section:Definitions
#(=> Section:Main
print("hi") 
#(=> Section:Testing
def test_forever ( ) :
    while True  :
#(=> Section:End
`);
        await goToTopOfMainCode(page);
        await switchToTestingFromMain(page);
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();
        await expect(runButton(page)).toHaveText(/Stop$/, {timeout: 120000});
        // The tabs can't be used while the tests are running:
        await mainTab(page).click();
        await expect(selectedTab(page)).toContainText("Test code");
        await expect(runButton(page)).toHaveText(/Stop$/);
        await runButton(page).click();
        await expect(runButton(page)).toHaveText(/Run tests$/, {timeout: 120000});
        // And we can go on to run (and stop) again:
        await runButton(page).click();
        await expect(runButton(page)).toHaveText(/Stop$/, {timeout: 120000});
        await runButton(page).click();
        await expect(runButton(page)).toHaveText(/Run tests$/, {timeout: 120000});
    });

    test("clearDefaultProject() clears the Testing section too, and ends up at the top of Imports", async ({page}) => {
        await loadContent(page, `#(=> Strype:1:std
#(=> Section:Imports
#(=> Section:Definitions
#(=> Section:Main
print("hi") 
#(=> Section:Testing
def test_a ( ) :
    assert 1 < 2 
#(=> Section:End
`);
        await expect(page.locator(".frame-div")).toHaveCount(3);
        await clearDefaultProject(page);
        await expect(page.locator(".frame-div")).toHaveCount(0);
        await expect(selectedTab(page)).toContainText("My code");
        await expect(page.locator("#frameContainer_-4")).toBeHidden();
        // The cursor is at the top of Imports: a frame typed there goes there
        await pressFrameShortcut(page, "i");
        await waitForEditorSettled(page);
        await expect(page.locator("#frameContainer_-1 .frame-div[data-frameType='if']")).toHaveCount(0);
        await expect(page.locator("#frameContainer_-1 .frame-div")).toHaveCount(1);
    });

    test("Which of My code and Testing is showing survives a page refresh", async ({page}) => {
        await switchToTestingFromMain(page);
        await expect(selectedTab(page)).toContainText("Test code");
        await page.reload();
        await page.waitForSelector(".frame-container");
        await expect(selectedTab(page)).toContainText("Test code");
        await expect(page.locator("#frameContainer_-4")).toBeVisible();
    });

    test("Running tests reports a failure and highlights the offending frame", async ({page}) => {
        await enterTestingSection(page);

        // Build: def test_fail():\n    int("x")
        await pressFrameShortcut(page, "d");
        await waitForEditorSettled(page);
        await page.keyboard.type("test_fail");
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown"); // name -> function description
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown"); // function description -> body
        await waitForEditorSettled(page);
        await pressFrameShortcut(page, "c");
        await waitForEditorSettled(page);
        await page.keyboard.type("int(\"x\")");
        await waitForEditorSettled(page);

        // Sanity check the above actually landed inside Testing and not elsewhere (e.g. Definitions
        // -- an earlier version of this test silently mis-navigated there):
        await expect(page.locator("#frameContainer_-4 span", {hasText: /^int$/})).toHaveCount(1);

        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();

        const consoleLoc = page.locator("#peaConsole");
        await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toContain("1 passed, 1 failed");
        const consoleContent = await consoleLoc.inputValue();
        expect(consoleContent).toContain("FAILED test_fail:");
        expect(consoleContent).toContain("ValueError: invalid literal for int()");

        // The failing test's int("x") call should be highlighted in the editor, the same way a
        // normal Run's runtime error is (see highlightTestFailures() in PythonExecutionArea.vue).
        // Mirrors expectHasVisibleErrorIcon() in check-error-locations.spec.ts: the label text lives
        // in a <span>, and the error icon is shown on the nearest enclosing frame header. Matches on
        // the exact label text (not a substring) since "int" is also a substring of "print":
        await checkFrameErrorCount(page, 1);
        const scssVars = await page.evaluate(() => (window as any)["StrypeSCSSVarsGlobals"]);
        const intSpan = page.locator("#frameContainer_-4 span", {hasText: /^int$/});
        const failingFrameHeader = intSpan.locator(
            `xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' ${scssVars.frameHeaderClassName} ')][1]`
        );
        await expect(failingFrameHeader).toHaveCount(1);
        await expect(failingFrameHeader.locator(".err-icon:visible")).toHaveCount(1);
    });

    test("Test function shortcut prefills test_ and test functions are shaded light brown", async ({page}) => {
        await enterTestingSection(page);

        // The shortcut creates a function definition named "test_" with the text cursor at the end of the name:
        await pressFrameShortcut(page, "s");
        await waitForEditorSettled(page);
        await page.keyboard.type("works");
        await waitForEditorSettled(page);
        const allFuncDefs = page.locator("#frameContainer_-4 .frame-div[data-frameType='funcdef']");
        await expect(allFuncDefs).toHaveCount(2); // the new one is at the top, above the default test function
        const funcDefFrame = allFuncDefs.first();
        await expect(funcDefFrame.locator(".label-slot-input").first()).toHaveText("test_works");
        await expect(funcDefFrame).toHaveCSS("background-color", "rgb(230, 210, 181)");

        // Renaming away from the test_ prefix removes the shading:
        await funcDefFrame.locator(".label-slot-input").first().click();
        await page.keyboard.press("Home");
        await page.keyboard.press("Delete");
        await waitForEditorSettled(page);
        await expect(funcDefFrame).not.toHaveCSS("background-color", "rgb(230, 210, 181)");
    });

    test("A function called setup in the Testing section runs before each test, and is shaded like a test; setUp and setup2 are ordinary functions", async ({page}) => {
        await loadContent(page, `#(=> Strype:1:std
#(=> Section:Imports
#(=> Section:Definitions
#(=> Section:Main
#(=> Section:Testing
x = 7 
y = 0 
def setup ( ) :
    global x
    x = 0 
def setUp ( ) :
    global y
    y = 1 
def setup2 ( ) :
    global y
    y = 2 
def test_first ( ) :
    global x
    x = x + 1 
    assert x == 1 
def test_second ( ) :
    global x
    x = x + 1 
    assert x == 1 
def test_others_did_not_run ( ) :
    assert y == 0 
#(=> Section:End
`);
        await switchToTestingFromMain(page);
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        await runButton(page).click();
        // Both of the first two tests add one to x and expect to find 1, which they only do if setup() reset it to 0 before each of
        // them (the second would find 2 otherwise); and the last passes only if neither setUp nor setup2 ran:
        await expect.poll(async () => await page.locator("#peaConsole").inputValue(), {timeout: 120000}).toContain("3 passed, 0 failed");

        const funcDef = (name: string) => page.locator("#frameContainer_-4 .frame-div[data-frameType='funcdef']", {has: page.locator(".label-slot-input", {hasText: new RegExp("^" + name + "$")})}).first();
        await expect(funcDef("setup")).toHaveCSS("background-color", "rgb(230, 210, 181)");
        await expect(funcDef("test_first")).toHaveCSS("background-color", "rgb(230, 210, 181)");
        await expect(funcDef("setUp")).not.toHaveCSS("background-color", "rgb(230, 210, 181)");
        await expect(funcDef("setup2")).not.toHaveCSS("background-color", "rgb(230, 210, 181)");
    });

    test("Assert frame is only available inside a test function, not at the top level of Testing or in other sections", async ({page}) => {
        const assertFrames = page.locator(".frame-div[data-frameType='assert']");
        await expect(assertFrames).toHaveCount(0);

        // Not in My code (the default caret). The unmatched shortcut leaves the frame commands pane open:
        await pressFrameShortcut(page, "k");
        await waitForEditorSettled(page);
        await expect(assertFrames).toHaveCount(0);
        await page.keyboard.press("Escape");
        await waitForEditorSettled(page);

        await enterTestingSection(page);

        // Nor at the top level of the Testing section:
        await pressFrameShortcut(page, "k");
        await waitForEditorSettled(page);
        await expect(assertFrames).toHaveCount(0);
        await page.keyboard.press("Escape");
        await waitForEditorSettled(page);

        // Nor are the other statements of My code, such as a while loop (nor a class):
        await pressFrameShortcut(page, "w");
        await waitForEditorSettled(page);
        await expect(page.locator("#frameContainer_-4 .frame-div[data-frameType='while']")).toHaveCount(0);
        await page.keyboard.press("Escape");
        await pressFrameShortcut(page, "c");
        await waitForEditorSettled(page);
        await expect(page.locator("#frameContainer_-4 .frame-div[data-frameType='classdef']")).toHaveCount(0);
        await page.keyboard.press("Escape");

        // Only functions (and comments, blanks and variable assignments) are:
        await pressFrameShortcut(page, "=");
        await waitForEditorSettled(page);
        await expect(page.locator("#frameContainer_-4 .frame-div[data-frameType='varassign']")).toHaveCount(1);
    });

    test("A statement typed at the top level of the Testing section moves into a new test function", async ({page}) => {
        const testFunctions = page.locator("#frameContainer_-4 .frame-div[data-frameType='funcdef']");
        await enterTestingSection(page);
        await page.keyboard.type("x");
        await waitForEditorSettled(page);
        await page.keyboard.press("Backspace");
        await page.keyboard.type("while ");
        // Typing the keyword moves the frame into the new test function, so let that finish before typing the condition:
        await waitForEditorSettled(page);
        await typeIndividually(page, "True");

        await expect(selectedTab(page)).toContainText("Test code");
        // A new test function at the top (above the starter one), holding the while loop, and nothing else at the top level:
        await expect(testFunctions).toHaveCount(2);
        await expect(testFunctions.nth(0).locator(".label-slot-input").first()).toHaveText("test_1");
        await expect(testFunctions.nth(0).locator(".frame-div[data-frameType='while']")).toHaveCount(1);
        await expect(page.locator("#frameContainer_-4 .frame-div[data-frameType='while']")).toHaveCount(1);
        await expect(page.locator("#frameContainer_-3 .frame-div[data-frameType='while']")).toHaveCount(0);
    });

    test("Pasting statements at the top level of the Testing section is refused, but functions are fine", async ({page}) => {
        await enterTestingSection(page);
        await doPagePaste(page, "print(1)\n");
        await waitForEditorSettled(page);
        await expect(page.locator("#frameContainer_-4 .frame-div[data-frameType='funccall']")).toHaveCount(0);
        await doPagePaste(page, "if True:\n    pass\n");
        await waitForEditorSettled(page);
        await expect(page.locator("#frameContainer_-4 .frame-div[data-frameType='if']")).toHaveCount(0);
        // Functions, with any statements inside, go in:
        await doPagePaste(page, "def helper():\n    if True:\n        print(1)\n");
        await expect(page.locator("#frameContainer_-4 .frame-div[data-frameType='funcdef']")).toHaveCount(2);
        await expect(page.locator("#frameContainer_-4 .frame-div[data-frameType='if']")).toHaveCount(1);
    });

    test("The functions in Test code are only offered by auto-completion in Test code", async ({page}) => {
        const autoCompletion = page.locator("[id$='_AutoCompletion']");
        // In My code (where the cursor is), the starter test function isn't offered: the program can't call tests.
        // (Ctrl+Space at the frame cursor adds a function call frame and opens its auto-completion.)
        await page.keyboard.press("Control+Space");
        await waitForEditorSettled(page);
        await expect(autoCompletion.getByText("Python", {exact: true})).toBeVisible();
        await expect(autoCompletion).not.toContainText("test_my_code");
        await expect(autoCompletion).not.toContainText("My functions");
        await page.keyboard.press("Escape");
        await waitForEditorSettled(page);

        // In a test function in Test code, both it and the other test function are offered:
        await enterTestingSection(page);
        await pressFrameShortcut(page, "s");
        await waitForEditorSettled(page);
        await page.keyboard.type("mine");
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown"); // name -> function description
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown"); // function description -> body
        await waitForEditorSettled(page);
        await pressFrameShortcut(page, "c"); // a function call
        await waitForEditorSettled(page);
        await typeIndividually(page, "te");
        // (The auto-completion of the empty function call frame added in My code above is still in the page, so take the latest one:)
        await expect(autoCompletion.last()).toContainText("My functions");
        await expect(autoCompletion.last()).toContainText("test_my_code");
        await expect(autoCompletion.last()).toContainText("test_mine");
    });

    test("Assert frame can be used inside a test function", async ({page}) => {
        const assertFrames = page.locator(".frame-div[data-frameType='assert']");
        await enterTestingSection(page);
        await pressFrameShortcut(page, "s");
        await waitForEditorSettled(page);
        await page.keyboard.type("fails");
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown"); // name -> function description
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown"); // function description -> body
        await waitForEditorSettled(page);
        await pressFrameShortcut(page, "k");
        await waitForEditorSettled(page);
        await typeIndividually(page, "1 > 2");
        await waitForEditorSettled(page);
        await expect(assertFrames).toHaveCount(1);

        const runTestsButton = runButton(page);
        await expect(runTestsButton).toBeEnabled({timeout: 120000});
        await runTestsButton.click();
        const consoleLoc = page.locator("#peaConsole");
        await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toContain("1 passed, 1 failed");
        const consoleContent = await consoleLoc.inputValue();
        expect(consoleContent).toContain("FAILED test_fails:");
        // Just pytest's explanation of what failed (its lines prefixed with E) is shown after the FAILED line: not the
        // excerpt of the test's code, nor the closing line giving the file and line number:
        expect(consoleContent).toMatch(/\nE {7}assert 1 > 2/);
        expect(consoleContent).not.toContain("def test_fails");
        expect(consoleContent).not.toMatch(/\.py:\d+: /);
        expect(consoleContent).not.toContain(">  ");
    });

    test("Main code's top-level variables are not visible to the tests", async ({page}) => {
        await enterTestingSection(page);
        await pressFrameShortcut(page, "s");
        await waitForEditorSettled(page);
        await page.keyboard.type("uses_main");
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown"); // name -> function description
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown"); // function description -> body
        await waitForEditorSettled(page);
        await pressFrameShortcut(page, "k");
        await waitForEditorSettled(page);
        // myString is assigned in the default project's main code section only:
        await page.keyboard.type("myString");
        await waitForEditorSettled(page);

        const runTestsButton = runButton(page);
        await expect(runTestsButton).toBeEnabled({timeout: 120000});
        await runTestsButton.click();
        const consoleLoc = page.locator("#peaConsole");
        await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toContain("1 passed, 1 failed");
        expect(await consoleLoc.inputValue()).toContain("NameError");
    });

    test("Tests can read files from the assets file system", async ({page}) => {
        await enterTestingSection(page);
        await pressFrameShortcut(page, "s");
        await waitForEditorSettled(page);
        await page.keyboard.type("reads_asset");
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown"); // name -> function description
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown"); // function description -> body
        await waitForEditorSettled(page);
        await pressFrameShortcut(page, "k");
        await waitForEditorSettled(page);
        // Reading the bytes (not just opening) needs the worker to fetch the asset via the main thread;
        // a non-empty bytes object is truthy:
        await page.keyboard.type("open(\"/images/animals/panda.png\", \"rb\").read()");
        await waitForEditorSettled(page);

        const runTestsButton = runButton(page);
        await expect(runTestsButton).toBeEnabled({timeout: 120000});
        await runTestsButton.click();
        const consoleLoc = page.locator("#peaConsole");
        await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toContain("passed");
        expect(await consoleLoc.inputValue()).toContain("2 passed, 0 failed");
    });

    test("Tests can call functions defined in the Definitions section", async ({page}) => {
        // Create "def five(): return 5" in the (empty) Definitions section by clicking into it:
        await page.locator("#frameContainer_-2 .container-frames").click();
        await waitForEditorSettled(page);
        await pressFrameShortcut(page, "d");
        await waitForEditorSettled(page);
        await page.keyboard.type("five");
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown"); // name -> function description
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown"); // function description -> body
        await waitForEditorSettled(page);
        await pressFrameShortcut(page, "r");
        await waitForEditorSettled(page);
        await page.keyboard.type("5");
        await waitForEditorSettled(page);
        await expect(page.locator("#frameContainer_-2 .frame-div[data-frameType='funcdef']")).toHaveCount(1);

        // Then a test that calls it (an unimported name would be a NameError):
        await goToTopOfMainCode(page);
        await enterTestingSection(page);
        await pressFrameShortcut(page, "s");
        await waitForEditorSettled(page);
        await page.keyboard.type("calls_five");
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown");
        await waitForEditorSettled(page);
        await page.keyboard.press("ArrowDown");
        await waitForEditorSettled(page);
        await pressFrameShortcut(page, "k");
        await waitForEditorSettled(page);
        await page.keyboard.type("five()");
        await waitForEditorSettled(page);

        const runTestsButton = runButton(page);
        await expect(runTestsButton).toBeEnabled({timeout: 120000});
        await runTestsButton.click();
        const consoleLoc = page.locator("#peaConsole");
        await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toContain("passed");
        expect(await consoleLoc.inputValue()).toContain("2 passed, 0 failed");
    });

    test("Actors and images work in tests, with no keys pressed or mouse input", async ({page}) => {
        // The image is an 8x8 blue square:
        await loadContent(page, `#(=> Strype:1:std
#(=> Section:Imports
from strype.graphics import * 
import pytest 
#(=> Section:Definitions
blue_square  = load_image("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEElEQVR4nGNgYPiPAw0pCQCpcD/BFMrqcwAAAABJRU5ErkJggg==") 
player  = Actor(blue_square,100,100,"player") 
#(=> Section:Main
#(=> Section:Testing
def test_move ( ) :
    a  = Actor(blue_square) 
    a.move(5) 
    assert a.get_x()==5 
    a.turn(90) 
    a.move(10) 
    assert a.get_y()==10 
    a.set_location(1000,0) 
    assert a.is_at_edge() 
def test_collisions ( ) :
    a  = Actor(blue_square,102,100) 
    assert a.is_touching(player) 
    assert a.get_touching("player")==player 
    assert a.get_in_range(10)==[player] 
    a.remove_touching("player") 
    assert get_actors()==[a] 
    player.re_add(100,100) 
def test_only_own_and_definitions_actors ( ) :
    assert len(get_actors())==1 
    assert len(get_actors("player"))==1 
def test_images ( ) :
    img  = Image(10,10) 
    img.set_fill("red") 
    img.fill() 
    assert img.get_pixel(1,1).red==255 
    a  = Actor(img) 
    assert a.get_image().get_width()==10 
    assert player.get_image().get_pixel(1,1).blue==255 
    set_background("black") 
    assert get_background().get_width()==800 
    sync_graphics() 
def test_text ( ) :
    a  = Actor(blue_square) 
    a.say("Hello") 
    show_text("Score",0,0) 
    assert len(get_actors())==3 
def test_text_again ( ) :
    show_text("Score",0,0) 
    assert len(get_actors())==2 
def test_change_background ( ) :
    assert get_background() is None 
    set_background("red") 
def test_background_restored ( ) :
    assert get_background() is None 
def test_no_input ( ) :
    assert not key_pressed("a") 
    mouse  = get_mouse() 
    assert (mouse.x,mouse.y,mouse.button0)==(0,0,False) 
    assert get_mouse_click() is None 
    assert get_clicked_actor() is None 
    with pytest.raises(Exception,match="no key is ever pressed") :
        get_key() 
#(=> Section:End
`);
        // It's loaded showing My code, so switch over to the tests:
        await switchToTestingFromMain(page);
        await expect(runButton(page)).toBeEnabled({timeout: 120000});
        const consoleLoc = page.locator("#peaConsole");
        // Twice, as the second run is in a new Pyodide worker:
        for (let i = 0; i < 2; i++) {
            await runButton(page).click();
            await expect.poll(async () => await consoleLoc.inputValue(), {timeout: 120000}).toMatch(/^Running tests\.\.\.\n(9 passed, 0 failed\n|[\s\S]*(failed|Could not|error)[\s\S]*)$/);
            expect(await consoleLoc.inputValue()).toBe("Running tests...\n9 passed, 0 failed\n");
            await expect(runButton(page)).toBeEnabled({timeout: 120000});
            await expect(runButton(page)).toHaveText(/Run tests$/, {timeout: 120000});
        }
    });

    test("Test function shortcut is not available outside the Testing section", async ({page}) => {
        // The default caret is in My code; "s" must not create a function definition there:
        await pressFrameShortcut(page, "s");
        await waitForEditorSettled(page);
        // (The only function definition in the project is the default test function in Testing)
        await expect(page.locator(".frame-div[data-frameType='funcdef']")).toHaveCount(1);
        await expect(page.locator("#frameContainer_-3 .frame-div[data-frameType='funcdef'], #frameContainer_-2 .frame-div[data-frameType='funcdef']")).toHaveCount(0);
    });
});

test("clicking to the right of the tabs while Test code is showing puts the frame cursor at the top of the test code", async ({ page }) => {
    await switchToTestingFromMain(page);
    // Move the frame cursor away from the top of the testing code by adding a frame, so the click has something to change:
    await pressFrameShortcut(page, "f");
    await waitForEditorSettled(page);
    const box = await heading(page).boundingBox();
    if (!box) {
        throw new Error("No heading");
    }
    await page.mouse.click(box.x + box.width - 5, box.y + box.height / 2);
    await waitForEditorSettled(page);
    const cursor = await checkFrameXorTextCursor(page, true);
    // The cursor must be visible, and inside the showing testing section rather than the hidden main code:
    expect(await cursor.asElement()?.boundingBox()).not.toBeNull();
    expect(await cursor.evaluate((el) => !!(el as Element).closest("#frameContainer_-4"))).toBe(true);
});

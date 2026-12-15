import { test, expect, Page } from "@playwright/test";
import en from "../../../src/localisation/en/en_main.json";
import { setupStrypeTest } from "../support/general";

// The four layout buttons (tabs collapsed/expanded, split collapsed/expanded) only appear when the
// PEA's content is hovered:
async function chooseLayout(page: Page, nthButton: number): Promise<void> {
    await page.locator("#peaTabContentContainerDiv").hover();
    await page.click(`.pea-toggle-layout-buttons-container > div:nth-child(${nthButton})`);
}

test.describe("Python execution area tab headers", () => {
    test.beforeEach(async ({ page, browserName }, testInfo) => {
        await setupStrypeTest(page, browserName, testInfo, {skipPyodide: true});
    });

    test("tabs layout has separate Graphics, Console and Files headers", async ({ page }) => {
        await expect(page.locator("#graphicsPEATab")).toBeVisible();
        await expect(page.locator("#consolePEATab")).toBeVisible();
        await expect(page.locator("#consolePEATab")).toContainText(en.PEA.console);
        await expect(page.locator("#filesPEATab")).toBeVisible();
        await expect(page.locator("#consolePEATab .pea-turtle-img")).toHaveCount(0);
    });

    for (const [name, nthButton] of [["split collapsed", 3], ["split expanded", 4]] as const) {
        test(`${name} layout merges Graphics and Console into one Output header`, async ({ page }) => {
            await chooseLayout(page, nthButton);
            await expect(page.locator("#graphicsPEATab")).toBeHidden();
            const output = page.locator("#consolePEATab");
            await expect(output).toBeVisible();
            await expect(output).toContainText(en.PEA.output);
            await expect(output).not.toContainText(en.PEA.console);
            // Both icons: the turtle image, then the console glyph:
            await expect(output.locator(".pea-turtle-img")).toBeVisible();
            await expect(output).toContainText("❱⎽");
            await expect(page.locator("#filesPEATab")).toBeVisible();
            // Output is the selected header, and the console and graphics areas are showing together:
            await expect(output).toHaveClass(/active/);
            await expect(page.locator("#peaConsole")).toBeVisible();
            await expect(page.locator("#peaGraphicsContainerDiv")).toBeVisible();

            // Files replaces both, and Output brings both back:
            await page.click("#filesPEATab");
            await expect(page.locator("#filesPEATab")).toHaveClass(/active/);
            await expect(page.locator(".file-system-pane")).toBeVisible();
            await expect(page.locator("#peaConsole")).toBeHidden();
            await page.click("#consolePEATab");
            await expect(output).toHaveClass(/active/);
            await expect(page.locator("#peaConsole")).toBeVisible();
            await expect(page.locator("#peaGraphicsContainerDiv")).toBeVisible();
        });
    }

    test("going from the Graphics tab to a split layout leaves Output selected", async ({ page }) => {
        await page.click("#graphicsPEATab");
        await expect(page.locator("#graphicsPEATab")).toHaveClass(/active/);
        await chooseLayout(page, 3);
        await expect(page.locator("#consolePEATab")).toHaveClass(/active/);
    });

    test("tab headers drop their labels, keeping the icons, rather than wrapping when narrow", async ({ page }) => {
        const tabs = ["#graphicsPEATab", "#consolePEATab", "#filesPEATab"];
        // All with their labels when there's plenty of room:
        await page.setViewportSize({width: 1600, height: 900});
        await expect(page.locator("#filesPEATab .pea-tab-label")).toBeVisible();

        // Narrow enough that the full headers would not fit on one line:
        await page.setViewportSize({width: 900, height: 900});
        await expect(page.locator("#filesPEATab .pea-tab-label")).toBeHidden();
        await expect(page.locator("#consolePEATab .pea-tab-label")).toBeHidden();
        const tops = await Promise.all(tabs.map((t) => page.locator(t).evaluate((el) => el.getBoundingClientRect().top)));
        expect(new Set(tops.map(Math.round)).size).toBe(1);
        // The name is still available:
        await expect(page.locator("#filesPEATab")).toHaveAttribute("title", en.PEA.fileSystem);

        // And the labels come back when there's room again:
        await page.setViewportSize({width: 1600, height: 900});
        await expect(page.locator("#filesPEATab .pea-tab-label")).toBeVisible();
    });

    test("tab headers never show wrapped, even for one frame, when becoming narrow", async ({ page }) => {
        await page.setViewportSize({width: 1600, height: 900});
        await expect(page.locator("#filesPEATab .pea-tab-label")).toBeVisible();
        // Record, each time the width changes, whether the headers are on more than one line at the point the browser is about
        // to paint. The app updates the headers in the callback of a resize observer on the controls' width probe (see
        // updateCompactTabHeaders()), and observers are called in the order they were created: so ours, created later, sees
        // the layout as the browser is about to paint it. (Sampling from a timer instead can run after the viewport has been
        // resized but before the browser has called the observers, and see a layout that was never painted.)
        await page.evaluate(() => {
            const w = window as any;
            w.wrappedFrames = 0;
            w.sampledFrames = 0;
            new ResizeObserver(() => {
                w.sampledFrames++;
                const tops = ["graphicsPEATab", "consolePEATab", "filesPEATab"].map((id) => Math.round(document.getElementById(id)?.getBoundingClientRect().top ?? -1));
                if (new Set(tops).size > 1) {
                    w.wrappedFrames++;
                }
            }).observe(document.querySelector(".pea-controls-width-probe") as Element);
        });
        for (let width = 1500; width >= 900; width -= 50) {
            await page.setViewportSize({width, height: 900});
        }
        await expect(page.locator("#filesPEATab .pea-tab-label")).toBeHidden();
        // (the sampling must have happened)
        expect(await page.evaluate(() => (window as any).sampledFrames)).toBeGreaterThan(0);
        expect(await page.evaluate(() => (window as any).wrappedFrames)).toBe(0);
    });

    test("the icon and label of a tab header have a gap between them", async ({ page }) => {
        await page.setViewportSize({width: 1600, height: 900});
        await expect(page.locator("#graphicsPEATab .pea-tab-label")).toBeVisible();
        const gap = await page.locator("#graphicsPEATab").evaluate((el) => {
            const img = el.querySelector("img")?.getBoundingClientRect();
            const label = el.querySelector(".pea-tab-label")?.getBoundingClientRect();
            return (label?.left ?? 0) - (img?.right ?? 0);
        });
        expect(gap).toBeGreaterThan(2);
    });
});

// These need Pyodide, as the Run button only says "Run" or "Run tests" once it has loaded:
test.describe("Python execution area tab headers, with the Run button ready", () => {
    test.beforeEach(async ({ page, browserName }, testInfo) => {
        await setupStrypeTest(page, browserName, testInfo, {timeoutMs: 120_000});
        await expect(page.locator("#runButton")).toBeEnabled({timeout: 60_000});
    });

    // Checks that the headers are on one line, and only lack their labels if those would not fit:
    const expectCorrectHeaders = (page: Page, when: string) => expect.poll(() => page.evaluate(() => {
        const controls = document.getElementById("peaControlsDiv") as HTMLElement;
        const isOnOneLine = () => new Set(["graphicsPEATab", "consolePEATab", "filesPEATab"]
            .map((id) => Math.round(document.getElementById(id)?.getBoundingClientRect().top ?? -1))).size == 1;
        if (!isOnOneLine()) {
            return "wrapped";
        }
        if (controls.classList.contains("pea-compact-tabs")) {
            controls.classList.remove("pea-compact-tabs");
            const fits = isOnOneLine();
            controls.classList.add("pea-compact-tabs");
            return fits ? "needlessly compact" : "correct";
        }
        return "correct";
    }), {message: when}).toBe("correct");

    test("tab headers stay correct when switching between My code and Test code at the same width", async ({ page }) => {
        // The Run button is wider in Test code, so at some widths only My code has room for the labels:
        let widthsWhereViewsDiffer = 0;
        const label = page.locator("#filesPEATab .pea-tab-label");
        for (let width = 1500; width >= 900; width -= 20) {
            await page.setViewportSize({width, height: 900});
            await page.locator("[data-tab='main']").click();
            await expectCorrectHeaders(page, `My code at ${width}`);
            const labelledInMyCode = await label.isVisible();
            await page.locator("[data-tab='tests']").click();
            await expectCorrectHeaders(page, `Test code at ${width}`);
            if (labelledInMyCode && !await label.isVisible()) {
                widthsWhereViewsDiffer++;
            }
        }
        expect(widthsWhereViewsDiffer).toBeGreaterThan(0);
    });
});

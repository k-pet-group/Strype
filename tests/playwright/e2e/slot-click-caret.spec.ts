import { test, expect, Page } from "@playwright/test";
import { setupStrypeTest } from "../support/general";
import { enterCode, waitForEditorSettled } from "../support/editor";

test.beforeEach(async ({ page, browserName }, testInfo) => {
    await setupStrypeTest(page, browserName, testInfo, {timeoutMs: 60000, skipPyodide: true});
});

// Clicks just past the right-hand end of the text of the slot with the given content, and checks that the
// text cursor ends up there:
async function checkClickAtEndOfSlot(page: Page, content: string) : Promise<void> {
    const slot = page.locator("span[contenteditable]", {hasText: new RegExp("^" + content + "$")});
    const box = await slot.boundingBox();
    if (box === null) {
        throw new Error("Slot not visible: " + content);
    }
    await page.mouse.click(box.x + box.width - 1, box.y + box.height / 2);
    await waitForEditorSettled(page);
    await expect.poll(() => page.evaluate(() => {
        const selection = document.getSelection();
        return [selection?.focusNode?.textContent, selection?.focusOffset];
    })).toEqual([content, content.length]);
}

test.describe("Clicking in a slot", () => {
    // Firefox puts the text cursor at the start of the line if any ancestor of the clicked slot is draggable.
    // Joint frames used to leave the frames above them draggable, as they have no parentId to follow.
    test("places the text cursor at the click inside a joint frame", async ({page}) => {
        await enterCode(page, ["", "", "if first:\n    pass\nelif second:\n    pass\nelse:\n    print(third)\n"]);
        // In the header of a joint frame:
        await checkClickAtEndOfSlot(page, "second");
        // In a frame in the body of a joint frame:
        await checkClickAtEndOfSlot(page, "third");
    });
});

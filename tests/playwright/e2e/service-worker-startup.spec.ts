import { test, expect } from "@playwright/test";

// The Python workers are created as the page loads, which on a first visit is before the service
// worker (that they need in order to run code) is active.  Delaying the service worker makes sure of
// that: Firefox then only lets it control those workers if the page keeps asking it to.
test("Python becomes ready on a first visit when the service worker is slow to install", async ({page, context}) => {
    test.setTimeout(120000);
    await context.route("**/compiled-service-worker.js", async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        await route.continue();
    });
    await page.goto("./", {waitUntil: "load"});
    await expect(page.locator("#runButton")).toBeEnabled({timeout: 90000});
});

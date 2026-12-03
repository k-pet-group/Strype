// Issue #1139: an actor pushed against the edge of the world by a tight loop (e.g. `while True: fish.move(5)`)
// must not keep sending location updates to the main thread once it has stopped moving.  These tests need no
// browser; they drive the SpriteManager (the worker-side half of the graphics) directly.
import {expect, test} from "@playwright/test";
import {SpriteManager, WORLD_HEIGHT, WORLD_WIDTH} from "../../../src/stryperuntime/image_and_collisions";
import {makeImageHandle, StrypeSpriteStateUpdate} from "../../../src/stryperuntime/worker_bridge_type";

function makeManager() {
    const updates: StrypeSpriteStateUpdate[] = [];
    const manager = new SpriteManager((u) => updates.push(u));
    const id = manager.addSprite({width: 10, height: 10, handle: makeImageHandle(0)}, true);
    updates.length = 0;
    return {manager, id, updates};
}

test.describe("Sprites at the edge of the world", () => {
    test("Pushing a sprite against the right edge stops sending updates once it is there", () => {
        const {manager, id, updates} = makeManager();
        for (let i = 0; i < 1000; i++) {
            const cur = manager.getSpriteLocation(id);
            manager.setSpriteLocation(id, (cur?.x ?? 0) + 5, cur?.y ?? 0);
        }
        // 400 / 5 = 80 steps to reach the edge; after that nothing has changed so nothing should be sent:
        expect(manager.getSpriteLocation(id)?.x).toBe(WORLD_WIDTH / 2);
        expect(updates.length).toBeLessThanOrEqual(80);
    });

    test("Pushing a sprite against each edge stops sending updates once it is there", () => {
        for (const [dx, dy] of [[-5, 0], [0, 5], [0, -5]]) {
            const {manager, id, updates} = makeManager();
            for (let i = 0; i < 1000; i++) {
                const cur = manager.getSpriteLocation(id);
                manager.setSpriteLocation(id, (cur?.x ?? 0) + dx, (cur?.y ?? 0) + dy);
            }
            const loc = manager.getSpriteLocation(id);
            expect(Math.abs(loc?.x ?? 0) <= WORLD_WIDTH / 2 && Math.abs(loc?.y ?? 0) <= WORLD_HEIGHT / 2).toBe(true);
            expect(updates.length).toBeLessThanOrEqual(120);
        }
    });
});

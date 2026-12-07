import { expect, test } from '@playwright/test';
import { useSceneClock, type GoldenPathWindow } from './harness';

test.use({ viewport: { width: 960, height: 600 } });

interface Shot {
  flying: boolean;
  eye: [number, number, number];
  aim: [number, number, number];
}

/** One frame of a tenth of a second, then where the camera stands and what it looks at. */
async function frame(page: import('@playwright/test').Page): Promise<Shot> {
  await page.clock.fastForward(100);
  return page.evaluate(() => {
    const { world } = (window as unknown as GoldenPathWindow).__goldenPath;
    const e = world.camera.position;
    const a = world.controls.target;
    return { flying: world.isFlying(), eye: [e.x, e.y, e.z], aim: [a.x, a.y, a.z] } as Shot;
  });
}

async function frames(page: import('@playwright/test').Page, seconds: number): Promise<Shot[]> {
  const out: Shot[] = [];
  for (let i = 0; i < Math.round(seconds * 10); i++) out.push(await frame(page));
  return out;
}

/** Compass bearing of the view, in degrees. */
const bearing = (s: Shot) => (Math.atan2(s.aim[2] - s.eye[2], s.aim[0] - s.eye[0]) * 180) / Math.PI;
const turn = (a: Shot, b: Shot) => Math.abs(((bearing(b) - bearing(a) + 540) % 360) - 180);
const speed = (a: Shot, b: Shot) => Math.hypot(b.eye[0] - a.eye[0], b.eye[1] - a.eye[1], b.eye[2] - a.eye[2]) / 0.1;

test('a jump across the eras lifts off the thread and holds its heading', async ({ page }) => {
  await useSceneClock(page);
  await page.goto('./?e2e#water-of-life');
  await frames(page, 4);
  await page.evaluate(() => (location.hash = 'daniel-and-marty'));
  const ride = (await frames(page, 8)).filter((s) => s.flying);
  await expect(page.locator('.panel-title')).toHaveText('Daniel and Marty');
  // Up to six seconds, as the README says.
  expect(ride.length).toBeGreaterThan(40);
  expect(ride.length).toBeLessThanOrEqual(61);

  // Riding beside the thread at this speed would swing the view through every bend, several
  // times a second. The ride climbs clear of the path instead…
  const middle = ride.slice(Math.floor(ride.length * 0.4), Math.ceil(ride.length * 0.6));
  for (const s of middle) expect(s.eye[1]).toBeGreaterThan(120);
  // …and up there the view does not turn at all.
  const turns = (shots: Shot[]) => shots.slice(1).map((s, i) => turn(shots[i], s));
  expect(Math.max(...turns(middle))).toBeLessThan(0.5);
  // It comes round once on the way up and once on the way down, never fast, and never to and fro:
  // all the turning of the whole ride adds up to less than a quarter circle.
  expect(Math.max(...turns(ride))).toBeLessThan(8);
  expect(turns(ride).reduce((a, b) => a + b, 0)).toBeLessThan(90);
});

test('stepping on before the camera has arrived keeps it moving', async ({ page }) => {
  await useSceneClock(page);
  await page.goto('./?e2e#paul-born');
  await frames(page, 4);
  const kept: number[] = [];
  let last = await frame(page);
  for (let press = 0; press < 5; press++) {
    await page.keyboard.press('ArrowRight');
    // The first frame of the new ride against the last frame of the one it replaced.
    const first = await frame(page);
    const before = speed(last, first);
    const second = await frame(page);
    if (press > 0) kept.push(speed(first, second) / Math.max(before, 1e-6));
    last = second;
    for (const s of await frames(page, 0.2)) last = s;
  }
  // A ride that started from rest each time would drop to nearly nothing at every press.
  for (const k of kept) expect(k).toBeGreaterThan(0.6);
});

test('labels stay on their lights while the camera rides', async ({ page }) => {
  await useSceneClock(page);
  await page.goto('./?e2e#paul-born');
  await frames(page, 4);
  await page.evaluate(() => (location.hash = 'residency-dinner'));
  let worst = 0;
  let seen = 0;
  for (let i = 0; i < 12; i++) {
    await page.clock.fastForward(100);
    const [off, n] = await page.evaluate(() => {
      const { world, layer } = (window as unknown as GoldenPathWindow).__goldenPath;
      const canvas = world.renderer.domElement.getBoundingClientRect();
      let off = 0;
      let n = 0;
      for (const l of layer.labels) {
        if (!l.el.matches('.lbl-event.on')) continue;
        const v = l.obj.position.clone().project(world.camera);
        const x = canvas.left + (v.x * 0.5 + 0.5) * canvas.width;
        const r = l.el.getBoundingClientRect();
        off = Math.max(off, Math.abs(r.left + r.width * l.obj.center.x - x));
        n++;
      }
      return [off, n];
    });
    worst = Math.max(worst, off);
    seen += n;
  }
  expect(seen).toBeGreaterThan(0);
  // The label renderer writes each label's place every frame; anything easing it would trail.
  expect(worst).toBeLessThan(2);
});

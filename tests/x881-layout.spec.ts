import { test, expect, type Page } from "@playwright/test";
import { choosePreset, exampleTitles, openAnimation } from "./helpers";

// Research for #881, not for merge: layout.spec.ts's paired-help sweep with
// the same setups (copied verbatim), opening each distinct pair's helps once
// per test instead of after every setup. A pair is distinct by everything it
// shows (labels, help and error text, options), so a pair whose content
// differs is swept again; every visible pair is still checked for level
// controls after every setup.

type Setup = () => Promise<unknown>;
const pairSetups: Record<string, (page: Page) => Promise<Setup[]>> = {
  "2D": async (page) => {
    await page.goto("/");
    await expect(page.locator("#artwork")).toBeVisible();
    const labels = await exampleTitles(page);
    // Each study's own pairs appear once it settles; sweeping before then
    // would find them mounting under it.
    const settled = () =>
      expect(page.locator(".plot-wrap")).toHaveAttribute("aria-busy", "false");
    const setups: Setup[] = labels.map((label) => async () => {
      await choosePreset(page, { label });
      await settled();
    });
    setups.push(async () => {
      await choosePreset(page, { label: "Light inside a circle" });
      await page
        .getByRole("combobox", { name: "Source coordinates" })
        .selectOption("polar");
      await settled();
    });
    // A phrase's third parameter pairs the second and third end values.
    setups.push(async () => {
      await choosePreset(page, { label: "A caustic gathered into a focus" });
      await settled();
      await openAnimation(page);
      await page
        .getByRole("button", { name: "+ Add a parameter", exact: true })
        .click();
      await expect(
        page.getByRole("textbox", { name: "Phase 1 key 3", exact: true }),
      ).toBeVisible();
    });
    // An iterated map's window appears only when it is not fitted.
    setups.push(async () => {
      await choosePreset(page, { label: "Clifford attractor" });
      await page
        .getByRole("checkbox", { name: "Fit the window to the iterates" })
        .uncheck();
      await settled();
    });
    return setups;
  },
  "3D": async (page) => {
    const setups: Setup[] = [];
    for (const preset of [
      "0",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "11",
      "12",
      "15",
      "17",
      "18",
      "19",
      "21",
      "24",
      "29",
      "30",
      "32",
      "35",
      "37",
      "39",
      "40",
      "43",
    ])
      setups.push(async () => {
        // A preset replaces the whole study, so these share one page: each
        // reload restarts the 3D notebook, about a second locally and three
        // on CI's software WebGL.
        if (!page.url().includes("study=3d")) await page.goto("/?study=3d");
        await choosePreset(page, preset);
        // Its pairs mount as it settles; sweeping before then would find
        // the previous study's.
        await expect(page.locator(".spatial-stage")).toHaveAttribute(
          "aria-busy",
          "false",
        );
        if (
          (await page
            .locator("#spatial-animation-section")
            .getAttribute("open")) === null
        )
          await page.locator("#spatial-animation-section > summary").click();
        await page
          .getByLabel("Animate", { exact: true })
          .selectOption("parameters");
      });
    // The surface probe's sliders pair only while it is on: a canal's, a
    // patch's, and a tangent developable's, framed ribbon's and ruled
    // surface's.
    for (const [preset, describes] of [
      ["Beads that lose their envelope", true],
      ["A torus revealing its centers", false],
      ["Helix · a ribbon staircase", true],
      ["The seam of a carried frame", true],
      ["Chords of a rising helix", true],
      // Already on a focal sheet, whose status words are its own.
      ["The curvature of an ellipsoid's focal sheet", false],
    ] as const)
      setups.push(async () => {
        await page.goto("/?study=3d");
        await choosePreset(page, { label: preset });
        if (describes)
          await page
            .getByLabel("Describe", { exact: true })
            .selectOption("surface");
        await page
          .getByRole("checkbox", {
            name: "Principal curvatures & centers at a point",
          })
          .check();
        await expect(page.locator(".spatial-probe .pair")).toBeVisible();
      });
    // On a mirror or interface, the light's and the mirror's.
    for (const [preset, target, name] of [
      [
        "A spherical bowl's cusped caustic",
        "light",
        "Wavefront, foci & rays at a point",
      ],
      [
        "A lamp in water over air",
        "mirror",
        "Principal curvatures & centers at a point",
      ],
    ] as const)
      setups.push(async () => {
        await page.goto("/?study=3d");
        await choosePreset(page, { label: preset });
        await page.getByLabel("Describe", { exact: true }).selectOption(target);
        await page.getByRole("checkbox", { name }).check();
        await expect(page.locator(".spatial-probe .pair")).toBeVisible();
      });
    // The involute input's anchor and string pair only while a
    // construction is built on it.
    setups.push(async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "A trefoil's string, unwound" });
      await expect(
        page.getByRole("textbox", { name: "Input string c", exact: true }),
      ).toBeVisible();
    });
    // So does the coil input's radius and angle.
    setups.push(async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "A coiled cord round a trefoil" });
      await expect(
        page.getByRole("textbox", { name: "Coil angle θ₀", exact: true }),
      ).toBeVisible();
    });
    // The cut's fields pair only while it is on, on a curve and a surface;
    // its refusal must not move them either.
    for (const preset of [
      "Trefoil · (2, 3)",
      "An ellipsoid hiding its centers",
    ])
      setups.push(async () => {
        await page.goto("/?study=3d");
        await choosePreset(page, { label: preset });
        await page.getByRole("checkbox", { name: "Cut with a plane" }).check();
        await expect(page.locator(".spatial-cut .pair").first()).toBeVisible();
      });
    // Other planes pair their offsets, and with them comes the choice of
    // side: here the corner preset's three planes.
    setups.push(async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, {
        label: "An ellipsoid with a corner cut away",
      });
      await expect(
        page.getByRole("group", { name: "Plane 3" }).locator(".pair").first(),
      ).toBeVisible();
    });
    // A camera path's views pair their turns and leg times under their
    // names, here the preset's seven, with its turns refused.
    setups.push(async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "Viviani's curve, from every side" });
      await page.getByLabel("View 6 turns", { exact: true }).fill("1.5");
      await page.getByRole("button", { name: "Play animation" }).click();
      await expect(page.locator(".animation-error")).toBeVisible();
      await expect(page.locator(".path-view .pair").first()).toBeVisible();
    });
    // Flown while the geometry moves, the views stand under the animation
    // camera, after the preset's parameter track.
    setups.push(async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "A helix's string, always level" });
      await expect(
        page.getByLabel("Animation camera", { exact: true }),
      ).toHaveValue("path");
      await expect(page.locator(".path-view .pair").first()).toBeVisible();
    });
    // Riding a ray pairs its crossing and its distances under the camera.
    setups.push(async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "Riding a ray through coma" });
      await expect(
        page.getByLabel("Animation camera", { exact: true }),
      ).toHaveValue("ride");
      await expect(
        page.getByLabel("Turn window", { exact: true }),
      ).toBeVisible();
    });
    // Scan for changes pairs its range's ends, and its counts, once open.
    setups.push(async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "The tanglecube's three events" });
      await page.getByText("Scan for changes", { exact: true }).click();
      await expect(page.getByLabel("Scan from", { exact: true })).toBeVisible();
    });
    return setups;
  },
  "4D": async (page) => {
    const setups: Setup[] = [];
    for (const preset of [
      "A cube beyond a cube",
      "Spherical loom",
      "An octahedron within",
      "Section garden",
      "A sphere in passing",
      "A ring in passing",
      "The missing middle",
      "Beside the wall",
      "Rings from a sphere",
      "Tori between two circles",
    ])
      setups.push(async () => {
        await page.goto("/?study=4d");
        await choosePreset(page, { label: preset });
      });
    setups.push(async () => {
      await page.goto("/?study=4d");
      await choosePreset(page, { label: "The missing middle" });
      await page
        .getByRole("combobox", { name: "View operation", exact: true })
        .selectOption("lifted");
      await page.getByText("Lift motion endpoints", { exact: true }).click();
    });
    setups.push(async () => {
      await page.goto("/?study=4d");
      await choosePreset(page, { label: "Tori between two circles" });
      await page
        .getByText("Latitude motion endpoints", { exact: true })
        .click();
    });
    return setups;
  },
};

// Opens every help toggle of each pair not already swept in this test, and
// its Show more, and returns how many it opened and how many pairs it skipped.
async function sweepDistinctPairs(
  page: Page,
  setups: Setup[],
  scope = "aside",
) {
  let checked = 0,
    skipped = 0;
  const seen = new Set<string>();
  for (const setup of setups) {
    await setup();
    for (const pair of await page.locator(`${scope} .pair`).all()) {
      if (!(await pair.isVisible())) continue;
      const controls = pair.locator(":scope > .field > :is(input, select)");
      const boxes = async () =>
        (await controls.evaluateAll((els) =>
          els.map((e) => {
            const r = e.getBoundingClientRect();
            const p = e.closest(".pair")!.getBoundingClientRect();
            return [Math.round(r.x - p.x), Math.round(r.y - p.y)];
          }),
        )) as [number, number][];
      const before = await boxes();
      for (const [x, y] of before)
        for (const [x2, y2] of before)
          if (x !== x2 && Math.abs(y - y2) < 30) expect(y2).toBe(y);
      const key = await pair.evaluate((p) => p.textContent ?? "");
      if (seen.has(key)) {
        skipped++;
        continue;
      }
      seen.add(key);
      for (const toggle of await pair.locator(".help-toggle").all()) {
        await toggle.click();
        const help = page.locator(
          `#${await toggle.getAttribute("aria-controls")}`,
        );
        await expect(help).toBeVisible();
        expect(await boxes()).toEqual(before);
        const more = help.locator(".help-more");
        if (await more.count()) {
          await more.click();
          await expect(help.locator(".hint-more")).toBeVisible();
          expect(await boxes()).toEqual(before);
        }
        await toggle.click();
        checked++;
      }
    }
  }
  return { checked, skipped };
}

for (const width of [1440, 390])
  for (const [notebook, setups] of Object.entries(pairSetups))
    test(`x881: help text in distinct paired fields moves neither neighbor at ${width}px in ${notebook}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      const list = await setups(page);
      test.setTimeout(60_000 + 6_000 * list.length);
      const { checked, skipped } = await sweepDistinctPairs(page, list);
      console.log(
        `x881 ${notebook} ${width}: ${checked} helps opened, ${skipped} pairs skipped`,
      );
      expect(checked).toBeGreaterThanOrEqual(3);
    });

import { test, expect, type Page } from "@playwright/test";
import { choosePreset } from "./helpers";
import { sweepNotebook, type Setup } from "./pair-sweep";

// The 3D notebook's pairs: a fixed list of examples with their parameter
// tracks open, and the settings that reveal a pair: the surface probe, a
// mirror's and a light's probe, the involute and coil inputs, the cut and
// its other planes, a camera path, a ride and Scan for changes
// (tests/pair-sweep.ts).
async function setups(page: Page): Promise<Setup[]> {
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
    setups.push({
      name: `example ${preset}, its parameter track`,
      run: async () => {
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
      },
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
    setups.push({
      name: `${preset}, the surface probe`,
      run: async () => {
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
      },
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
    setups.push({
      name: `${preset}, the ${target}'s probe`,
      run: async () => {
        await page.goto("/?study=3d");
        await choosePreset(page, { label: preset });
        await page.getByLabel("Describe", { exact: true }).selectOption(target);
        await page.getByRole("checkbox", { name }).check();
        await expect(page.locator(".spatial-probe .pair")).toBeVisible();
      },
    });
  // The involute input's anchor and string pair only while a
  // construction is built on it.
  setups.push({
    name: "A trefoil's string, unwound, the involute input",
    run: async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "A trefoil's string, unwound" });
      await expect(
        page.getByRole("textbox", { name: "Input string c", exact: true }),
      ).toBeVisible();
    },
  });
  // So does the coil input's radius and angle.
  setups.push({
    name: "A coiled cord round a trefoil, the coil input",
    run: async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "A coiled cord round a trefoil" });
      await expect(
        page.getByRole("textbox", { name: "Coil angle θ₀", exact: true }),
      ).toBeVisible();
    },
  });
  // The cut's fields pair only while it is on, on a curve and a surface;
  // its refusal must not move them either.
  for (const preset of ["Trefoil · (2, 3)", "An ellipsoid hiding its centers"])
    setups.push({
      name: `${preset}, cut with a plane`,
      run: async () => {
        await page.goto("/?study=3d");
        await choosePreset(page, { label: preset });
        await page.getByRole("checkbox", { name: "Cut with a plane" }).check();
        await expect(page.locator(".spatial-cut .pair").first()).toBeVisible();
      },
    });
  // Other planes pair their offsets, and with them comes the choice of
  // side: here the corner preset's three planes.
  setups.push({
    name: "An ellipsoid with a corner cut away, three planes",
    run: async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, {
        label: "An ellipsoid with a corner cut away",
      });
      await expect(
        page.getByRole("group", { name: "Plane 3" }).locator(".pair").first(),
      ).toBeVisible();
    },
  });
  // A camera path's views pair their turns and leg times under their
  // names, here the preset's seven, with its turns refused.
  setups.push({
    name: "Viviani's curve, from every side, a refused camera path",
    run: async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "Viviani's curve, from every side" });
      await page.getByLabel("View 6 turns", { exact: true }).fill("1.5");
      await page.getByRole("button", { name: "Play animation" }).click();
      await expect(page.locator(".animation-error")).toBeVisible();
      await expect(page.locator(".path-view .pair").first()).toBeVisible();
    },
  });
  // Flown while the geometry moves, the views stand under the animation
  // camera, after the preset's parameter track.
  setups.push({
    name: "A helix's string, always level, a flown camera path",
    run: async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "A helix's string, always level" });
      await expect(
        page.getByLabel("Animation camera", { exact: true }),
      ).toHaveValue("path");
      await expect(page.locator(".path-view .pair").first()).toBeVisible();
    },
  });
  // Riding a ray pairs its crossing and its distances under the camera.
  setups.push({
    name: "Riding a ray through coma, the ride",
    run: async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "Riding a ray through coma" });
      await expect(
        page.getByLabel("Animation camera", { exact: true }),
      ).toHaveValue("ride");
      await expect(
        page.getByLabel("Turn window", { exact: true }),
      ).toBeVisible();
    },
  });
  // Scan for changes pairs its range's ends, and its counts, once open.
  setups.push({
    name: "The tanglecube's three events, Scan for changes",
    run: async () => {
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "The tanglecube's three events" });
      await page.getByText("Scan for changes", { exact: true }).click();
      await expect(page.getByLabel("Scan from", { exact: true })).toBeVisible();
    },
  });
  return setups;
}

for (const width of [1440, 390])
  test(`help text in paired fields moves neither neighbor at ${width}px in 3D`, async ({
    page,
  }) => {
    await sweepNotebook(page, "3D", width, setups);
  });

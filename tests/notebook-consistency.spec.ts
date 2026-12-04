import { test, expect } from "@playwright/test";
import { choosePreset, exampleTitles, open } from "./helpers";

for (const width of [1440, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`notebooks share menus, explanation styles and paper at ${width}px in ${colorScheme}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme });
      let planarStyles: unknown;
      let planarHeader: unknown;
      let planarFrame: unknown;
      for (const spatial of [false, true]) {
        await page.goto(spatial ? "/?study=3d" : "/");
        const button = page.getByRole("button", {
          name: "Export image",
          exact: true,
        });
        await expect(button).toBeEnabled();
        const before = await button.boundingBox();
        await button.click();
        const menu = page.getByRole("menu", { name: "Export image" });
        await expect(menu).toBeVisible();
        expect(await button.boundingBox()).toEqual(before);
        const box = (await menu.boundingBox())!;
        expect(box.y).toBeCloseTo(before!.y + before!.height + 6, 0);
        expect(box.x + box.width).toBeCloseTo(before!.x + before!.width, 0);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        await expect(menu.getByRole("menuitem").first()).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(menu).toHaveCount(0);
        await expect(button).toBeFocused();
        const styles = await page.locator(".app:visible").evaluate((app) => {
          return [
            ".explanation h2",
            ".explanation p",
            ".formula",
            ".bottom-note",
            ".closing",
            ".explanation .section-label",
            ".plot-heading .eyebrow",
            ".plot-heading h1",
            ".plot-heading button",
            ".plot-meta",
            ".plot-meta .legend",
            "aside > .section-label",
          ].map((selector) => {
            const element = app.querySelector(selector);
            if (!element) return selector + " missing";
            const style = getComputedStyle(element);
            return [
              style.fontFamily,
              style.fontSize,
              style.lineHeight,
              style.letterSpacing,
              style.fontWeight,
              style.textTransform,
              style.color,
            ];
          });
        });
        // The frame around the drawing is shared; only the drawing differs.
        const frame = await page.locator(".app:visible").evaluate((app) => {
          const wrap = app.querySelector(".plot-wrap");
          const heading = app.querySelector(".plot-heading");
          const drawing = app.querySelector("#artwork, .spatial-canvas-wrap");
          if (!wrap || !heading || !drawing) return "frame missing";
          const style = getComputedStyle(wrap);
          return {
            border: style.border,
            radius: style.borderRadius,
            headingTop: Math.round(heading.getBoundingClientRect().top),
            drawingHeight: Math.round(drawing.getBoundingClientRect().height),
            wrapLeft: Math.round(wrap.getBoundingClientRect().left),
            wrapRight: Math.round(wrap.getBoundingClientRect().right),
            sidebarFirst: app
              .querySelector("aside")
              ?.firstElementChild?.textContent?.trim(),
            sidebarHeading: !!app.querySelector("aside h1"),
          };
        });
        if (spatial) expect(frame).toEqual(planarFrame);
        else planarFrame = frame;
        await expect(
          page.locator(".app:visible .explanation .section-label"),
        ).toHaveText(spatial ? "BEHIND THE FOLDS" : "BEHIND THE LINES");
        if (spatial) expect(styles).toEqual(planarStyles);
        else planarStyles = styles;
        const header = page.locator(".app:visible header");
        const brand = header.locator(".brand-name");
        const headerShape = {
          text: await header.innerText(),
          height: (await header.boundingBox())!.height,
          brandLines: Math.round(
            (await brand.boundingBox())!.height /
              parseFloat(
                await brand.evaluate((e) => getComputedStyle(e).fontSize),
              ),
          ),
        };
        expect(headerShape.brandLines).toBe(1);
        // Both headers end with Make physical for their printable curve,
        // at the same height.
        expect(headerShape.text).toMatch(/\nMake physical…$/);
        if (spatial) expect(headerShape).toEqual(planarHeader);
        else planarHeader = headerShape;
        const rgb = colorScheme === "dark" ? [11, 21, 23] : [243, 241, 234];
        await expect(
          page.locator(spatial ? ".spatial-stage" : "article"),
        ).toHaveCSS("background-color", `rgb(${rgb.join(", ")})`);
        if (spatial) {
          const pixel = await page
            .locator("#spatial-artwork")
            .evaluate((c: HTMLCanvasElement) => {
              const gl = c.getContext("webgl")!;
              const bytes = new Uint8Array(4);
              gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
              return Array.from(bytes).slice(0, 3);
            });
          expect(pixel).toEqual(rgb);
        } else {
          await expect(page.locator("#artwork")).toHaveCSS(
            "background-color",
            `rgb(${rgb.join(", ")})`,
          );
        }
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        await page.screenshot({
          path: testInfo.outputPath(`${spatial ? "3d" : "2d"}.png`),
          fullPage: true,
        });
        await page
          .locator(".app:visible .explanation")
          .scrollIntoViewIfNeeded();
        await page.screenshot({
          path: testInfo.outputPath(`${spatial ? "3d" : "2d"}-explanation.png`),
        });
      }
    });
  }
}

test("each 3D example names itself above a shared construction title", async ({
  page,
}) => {
  // It opens every 3D example in turn, about 90 ms each locally but up to
  // 1.4 s on CI beside the heaviest 3D specs, and its last step waits for
  // the engine to work through every example's study first. A fixed cap
  // erodes as examples are added: 240 s, set for about 100, ran out at
  // 166 (#509). So the budget is a minute plus 2.5 s an example.
  test.setTimeout(240_000);
  await page.goto("/?study=3d");
  const heading = page.locator(".app:visible .plot-heading");
  const titles = await exampleTitles(page);
  expect(titles).toHaveLength(171);
  test.setTimeout(60_000 + 2_500 * titles.length);
  // The construction, not the example, titles the drawing.
  const involutes = [
    "A staircase's shadow, unwinding",
    "Unwinding a staircase",
    "A knot shedding filaments",
    "Filaments off a cusp",
    "A helix's string, always level",
    "A helix unwound into a veil",
    "Strings swung round a three-cornered hat",
    "A string swept across a four-cornered crown",
  ];
  const inversions = [
    "A rippling ring, inverted, and its shadow",
    "A staircase drawn into a sphere",
    "A trefoil turned inside out",
    "Inverted perpendiculars",
    "A rose that misses the center",
    "Three petals from a deltoid's feet",
  ];
  const framed = [
    "A band around the trefoil",
    "Strands braided on a helix",
    "The seam of a carried frame",
    "A six-stranded rope round a trefoil",
    "Four strands wound round a cinquefoil",
    "A braided cable running to the horizon",
    "A coiled trefoil, near and far",
    "Threads twisted round a coiled helix",
    "A ribbon twisted forty times along a trefoil",
  ];
  const ruled = [
    "A harmonic loom",
    "Chords across the trefoil",
    "Chords of a rising helix",
    "Chords across a knot's reflection",
    "A screw band coiled round a ring",
    "Treads folding into cones round a ring",
    "Round a hyperboloid's throat",
  ];
  const canals = [
    "Six currents braided into a tower",
    "A coiled cord round a trefoil",
    "A tube around the trefoil",
    "A frame riding inside a tube",
    "A necklace of spheres",
    "Beads that lose their envelope",
    "Viviani's curve, from every side",
    "A horn of perpendicular feet",
    "Where a helix's tangents land",
    "A trefoil's string, unwound",
    "Beads running around a trefoil",
    "Inside a trefoil's tube",
    "Down a torus's tunnel",
    "An engraved trefoil tube",
    "A Lissajous knot, seen from three sides",
    "A beaded trefoil wound with spiral stripes",
    "A cord twisted round a spring",
    "A rhumb line spiraling into its pole",
    "A cage of rings round a (3, 4) knot",
    "A spring of tubing closed into a ring",
    "A coiled tube running into the distance",
    "A seashell growing on its spiral",
    "A tube through a deltoid's reflections",
  ];
  const surfaces = [
    "A torus revealing its centers",
    "A sphere collapsing to one focus",
    "The focal sheets of an ellipsoid",
    "An elliptic cylinder and its evolute",
    "An ellipsoid hiding its centers",
    "The whole focal surface of an ellipsoid",
    "An ellipsoid with a corner cut away",
    "An ellipsoid's centers, sliced to its middle",
    "An ellipsoid's parallel surface",
    "A spheroid's evolute, spun about its axis",
    "The curvature of an ellipsoid's focal sheet",
    "Where an ellipsoid's curvatures meet",
    "Through an ellipsoid's umbilic",
    "Centers of curvature inside an ellipsoid",
    "The cuspidal edges of a parallel surface",
    "The ridges of an ellipsoid",
    "A monkey saddle",
  ];
  const threads = [
    "Threads finding their way around a torus",
    "A torus woven from one point",
    "Great circles through a pole",
    "A thread that keeps its way as a stair opens",
    "Helices rising round a cylinder",
    "Every thread from an umbilic meets at the opposite one",
    "One thread weaves a band round an ellipsoid",
    "A straight thread across a saddle",
  ];
  const arrows = [
    "The arrow that came home turned",
    "An arrow carried along a torus thread",
    "Threads that find the hole",
    "An arrow carried round a spherical star",
    "A star's turn growing with its area",
    "An arrow that keeps its way as a stair opens",
  ];
  const minimal = [
    "A staircase becoming a throat",
    "A spiral ramp opening into a funnel",
    "A double helix of centers unwinding",
    "A stair's offset folding along two helices",
    "A helicoid staircase",
    "A catenoid's throat",
    "Midway from helicoid to catenoid",
    "A catenoid coiling past its seam",
  ];
  const mirrors = [
    "A paraboloid gathering light",
    "A tilted beam folding into coma",
    "A spherical bowl's cusped caustic",
    "An ellipsoid refocusing its lamp",
    "A cup's nephroid",
    "A cup's nephroid on its floor",
    "A lamp sealed in an ellipsoid",
    "Following light into a trough",
    "Riding a ray through coma",
    "Where a tilted dish focuses sharply",
    "An astigmatic dish's folded caustics",
    "A half-turn mirror opening into a throat",
  ];
  const interfaces = [
    "A glass ellipsoid focusing a beam",
    "A glass dome's ring of light",
    "A glass dome's luminous ring, close up",
    "A lamp in water over air",
    "Conic sections cut from a cone of light",
    "A deltoid of light beneath a monkey saddle",
  ];
  const levels = [
    "A sphere and its latitudes",
    "The spiric sections of Perseus",
    "Villarceau circles",
    "Two drops meeting",
    "A double torus",
    "The tanglecube",
    "A gyroid, cut open",
    "A thread between two drops",
    "A Klein bottle passing through itself",
    "A Schwarz surface breathing",
    "A gyroid peeled and regrown",
    "A Klein bottle in twenty-four slices",
    "Spiric sections through three nested tori",
    "Where a Klein bottle's neck passes through its wall",
    "A ring through a sphere",
    "Two drops become one",
    "The instant a handle appears",
    "The tanglecube's three events",
    "Two handles open at once",
  ];
  const eyebrows = new Set<string>();
  for (const label of titles) {
    await choosePreset(page, { label });
    await expect(heading.locator("h1")).toHaveText(
      label === "A knot through perpendiculars" ||
        label === "A cinquefoil strung to its center" ||
        label === "A trefoil's perpendicular feet, swept at any t" ||
        label === "A deltoid's feet, through its cusps" ||
        label === "A trefoil's feet and their shadow" ||
        label === "A tilting circle's cardioid, face on"
        ? "Tangent-foot curve"
        : label === "A coil hidden between samples" ||
            label === "A trefoil's osculating circle, all the way round" ||
            label === "Epicycles drawing a cinquefoil" ||
            label === "An osculating circle gliding round Viviani's window" ||
            label === "A spring folded into a cusp" ||
            label === "Wheels within wheels" ||
            label === "A corridor of loops" ||
            label === "A dandelion clock"
          ? "A curve in space"
          : label === "Half-turns around a helix" ||
              label === "A rippling rose's mirror images, face on"
            ? "Tangent-line orthotomic"
            : involutes.includes(label)
              ? "Filaments unwound from a curve"
              : inversions.includes(label)
                ? "A curve inverted in a sphere"
                : framed.includes(label) ||
                    label === "A ribbon along Rössler's band"
                  ? "A ribbon carried by a frame"
                  : ruled.includes(label)
                    ? "A surface of straight threads"
                    : canals.includes(label)
                      ? "A surface enveloping spheres"
                      : label === "Lorenz's two wings" ||
                          label === "A row of seeds wound up by a vortex" ||
                          label === "Spirals into a tiny sink"
                        ? "Paths that follow a field"
                        : label === "Four pursuers on a tetrahedron" ||
                            label === "A chase untangling a trefoil"
                          ? "Pursuers closing in space"
                          : surfaces.includes(label)
                            ? "A surface and its centers of curvature"
                            : threads.includes(label)
                              ? "Threads that go straight on a surface"
                              : arrows.includes(label)
                                ? "An arrow carried along a surface"
                                : minimal.includes(label)
                                  ? "A minimal surface bent, not stretched"
                                  : mirrors.includes(label)
                                    ? "A mirror and its caustics"
                                    : interfaces.includes(label)
                                      ? "An interface and its caustics"
                                      : levels.includes(label)
                                        ? "A level surface and its sections"
                                        : [
                                              "A knot remembers",
                                              "A surface remembers its bending",
                                            ].includes(label)
                                          ? "Finite spatial engraving"
                                          : "A ribbon of tangent lines",
    );
    eyebrows.add(await heading.locator(".eyebrow").innerText());
  }
  expect(eyebrows.size).toBe(171);
  expect(eyebrows).toContain("THREE HARMONICS; THE THREAD PAUSES TWICE");
  await choosePreset(page, { label: "Helix · a ribbon staircase" });
  await page.getByRole("textbox", { name: "z(t)", exact: true }).fill("t/4");
  await expect(heading.locator(".eyebrow")).toHaveText("YOUR OWN EXPLORATION");
  await expect(
    heading.getByRole("button", { name: "Rotate view" }),
  ).toBeVisible();
  await expect(
    heading.getByRole("button", { name: "Reset view" }),
  ).toBeVisible();
  // The legend describes the drawn study, so it waits for the edited one,
  // which can follow a backlog of examples on a slow engine.
  await expect(page.locator(".spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 120_000 },
  );
  await expect(page.locator(".app:visible .plot-meta .legend")).toContainText(
    /Base curve.*Tangent developable/,
  );
  await expect(heading.getByLabel("Projection", { exact: true })).toHaveValue(
    "orthographic",
  );
});

test("custom study is an edit status, not a preset action, in both notebooks", async ({
  page,
}) => {
  for (const spatial of [false, true]) {
    await page.goto(spatial ? "/?study=3d" : "/");
    // The reader's own study is named on the picker, never offered in the
    // gallery as an example to choose.
    const current = page.locator(".app:visible .example-current");
    await expect(current).not.toHaveText("Custom study");
    if (spatial) await choosePreset(page, "3");
    await page
      .getByRole("textbox", { name: spatial ? "z(t)" : "x(t)", exact: true })
      .fill(spatial ? "t/4" : "3*cos(t)");
    await expect(current).toHaveText("Custom study");
    expect(await exampleTitles(page)).not.toContain("Custom study");
    await choosePreset(page, "0");
    await expect(current).not.toHaveText("Custom study");
  }
});

test("playing on a phone snaps the drawing into view in both notebooks", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const spatial of [false, true]) {
    await page.goto(spatial ? "/?study=3d" : "/");
    const app = page.locator(".app:visible");
    await expect(app.locator(".plot-wrap")).toBeVisible();
    await open(
      page,
      spatial
        ? ".app:visible #spatial-animation-section"
        : ".app:visible #animation-section",
    );
    await app.getByRole("spinbutton", { name: "Duration (seconds)" }).fill("5");
    const play = app.getByRole("button", { name: "Play animation" });
    await play.scrollIntoViewIfNeeded();
    await expect(app.locator(".plot-wrap")).not.toBeInViewport();
    // Play jumps once its first frame is shown, so a refused start stays
    // beside its error. An instant jump fires every scroll event at its
    // final place; a smooth scroll passes through others on the way.
    await page.evaluate(() => {
      const w = window as unknown as { scrolls: number[] };
      w.scrolls = [];
      addEventListener("scroll", () => w.scrolls.push(scrollY));
    });
    await play.click();
    await expect(app.locator(".plot-wrap")).toBeInViewport({ ratio: 1 });
    const scrolls = await page.evaluate(
      () => (window as unknown as { scrolls: number[] }).scrolls,
    );
    expect(scrolls.length).toBeGreaterThan(0);
    expect(new Set(scrolls).size).toBe(1);
    // Resume has nothing to refuse: measured in the same task as the click,
    // an instant jump has already happened, while a smooth scroll would
    // still be under way.
    const place = () =>
      page.evaluate(() => {
        const visible = (e: HTMLElement) => e.offsetParent !== null;
        const wrap = [
          ...document.querySelectorAll<HTMLElement>(".plot-wrap"),
        ].find(visible)!;
        [...document.querySelectorAll<HTMLButtonElement>("button")]
          .find((b) => visible(b) && b.innerText === "Resume")!
          .click();
        const box = wrap.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= innerHeight;
      });
    await app.getByRole("button", { name: "Pause", exact: true }).click();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(app.locator(".plot-wrap")).not.toBeInViewport();
    expect(await place()).toBe(true);
  }
});

test("every 2D example names itself in its own words", async ({ page }) => {
  await page.goto("/");
  const eyebrow = page.locator(".app:visible .plot-heading .eyebrow");
  const lines = new Set<string>();
  const titles = await exampleTitles(page);
  for (const label of titles) {
    await choosePreset(page, { label });
    lines.add(await eyebrow.innerText());
  }
  expect(lines.size).toBe(titles.length);
  for (const line of lines) expect(line).not.toMatch(/FROM THE NOTEBOOKS/);
});

// Small phones, a folding phone's cover screen, or enlarged text wrap the
// export button to the start of its row, leaving no room to its left.
for (const width of [280, 320]) {
  test(`the export menu stays on screen when the header wraps at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    for (const notebook of ["2d", "3d", "4d"]) {
      await page.goto(notebook === "2d" ? "/" : `/?study=${notebook}`);
      const button = page.getByRole("button", {
        name: "Export image",
        exact: true,
      });
      await expect(button).toBeEnabled();
      await button.click();
      const box = (await page
        .getByRole("menu", { name: "Export image" })
        .boundingBox())!;
      const anchor = (await button.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y).toBeCloseTo(anchor.y + anchor.height + 6, 0);
      for (const item of await page.getByRole("menuitem").all()) {
        const itemBox = (await item.boundingBox())!;
        expect(itemBox.x).toBeGreaterThanOrEqual(0);
        expect(itemBox.x + itemBox.width).toBeLessThanOrEqual(width);
      }
      if (notebook !== "2d") continue;
      // An export error hangs from the same place and must fit too.
      await page.evaluate(() => {
        HTMLCanvasElement.prototype.toBlob = function (callback) {
          callback(null);
        };
      });
      await page.getByRole("menuitem", { name: /^PNG/ }).click();
      const alert = (await page.getByRole("alert").boundingBox())!;
      expect(alert.x).toBeGreaterThanOrEqual(0);
      expect(alert.x + alert.width).toBeLessThanOrEqual(width);
    }
  });
}

// Every notebook closes its sidebar with a link to the public repository,
// as isaacvelando.com closes its page. It opens a new tab so that following
// it never discards an unsaved study. On a phone the sidebar stacks below
// the drawing, so the link ends the page there.
for (const width of [1440, 390]) {
  test(`each notebook ends its sidebar with About this site at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const notebook of ["2d", "3d", "4d"]) {
      await page.goto(notebook === "2d" ? "/" : `/?study=${notebook}`);
      const app = page.locator(".app:visible");
      const links = app.getByRole("link", { name: "About this site" });
      await expect(links).toHaveCount(1);
      const link = links.first();
      await expect(link).toHaveAttribute(
        "href",
        "https://github.com/iwvelando/tangent-garden",
      );
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      // The sidebar's last element, after every control.
      expect(
        await app
          .locator("aside")
          .first()
          .evaluate((aside) =>
            aside.lastElementChild?.querySelector("a")?.textContent?.trim(),
          ),
      ).toBe("About this site");
      await link.scrollIntoViewIfNeeded();
      await expect(link).toBeInViewport();
      const box = (await link.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      if (width < 700) {
        const drawing = (await app
          .locator("#artwork, .spatial-canvas-wrap, .tesseract-canvas-wrap")
          .first()
          .boundingBox())!;
        expect(box.y).toBeGreaterThan(drawing.y + drawing.height);
      }
    }
  });
}

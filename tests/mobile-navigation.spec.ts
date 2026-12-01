import { test, expect, type Locator, type Page } from "@playwright/test";
import { choosePreset, examplesButton, scriptedKeyboard } from "./helpers";

test.use({ hasTouch: true });

// Every notebook drawing owns the gestures that start on it, upright on a
// phone as on a desktop: there is no mode to enter first. Each kind of
// drawing that takes touches (a 2D drawing, the 3D drawing and its face-on
// views, a 4D drawing and a paired one's panels) moves on the first drag,
// while a swipe on the page around it scrolls.
const kinds = [
  {
    name: "2D",
    path: "/",
    targets: ["#artwork"],
    next: "Unwinding a circle",
    journey: "Light finding a cusp",
  },
  {
    name: "3D",
    path: "/?study=3d",
    targets: ["#spatial-artwork"],
    next: "Cinquefoil · (2, 5)",
    journey: "Threads becoming surfaces",
  },
  {
    name: "3D face-on views",
    path: "/?study=3d",
    preset: "A rippling rose's mirror images, face on",
    targets: ["#spatial-artwork", ".plane-view"],
    stacked: true,
    next: "A staircase drawn into a sphere",
  },
  {
    name: "4D",
    path: "/?study=4d",
    targets: ["#tesseract-artwork"],
    next: "The missing middle",
    journey: "What a shadow leaves out",
  },
  {
    name: "4D paired panels",
    path: "/?study=4d",
    preset: "A circle over every point",
    targets: [".tesseract-panel"],
    next: "A flower below, a bouquet above",
  },
];

// The view a drawing shows: its camera, or failing that its markup.
const shown = (target: Locator) =>
  target.evaluate((e) =>
    e.tagName === "CANVAS"
      ? e.getAttribute("data-view")
      : (e.getAttribute("data-camera-center") ?? "") + e.innerHTML,
  );
const settledDrawing = (page: Page) =>
  expect(page.locator(".app:visible [aria-busy]").first()).toHaveAttribute(
    "aria-busy",
    "false",
  );

async function swipeAt(page: Page, x: number, y: number, dy = -100) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  for (let k = 1; k <= 10; k++)
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: y + (dy * k) / 10 }],
    });
  // Lift after a brief hold so inertial page scrolling cannot spill into the
  // next interaction.
  await page.waitForTimeout(120);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await cdp.detach();
}

// Shows the drawing, then checks that every drawing that takes touches
// moves on its first vertical drag without scrolling the page, and that a
// swipe on the page beneath them scrolls.
async function directGestures(page: Page, targets: readonly string[]) {
  const nav = page.getByRole("navigation", { name: "Notebook sections" });
  await settledDrawing(page);
  for (const selector of targets) {
    const all = page.locator(`.app:visible ${selector}`);
    expect(await all.count()).toBeGreaterThan(0);
    for (const target of await all.all()) {
      await nav.getByRole("button", { name: "Drawing", exact: true }).click();
      await target.evaluate((e) => {
        const r = e.getBoundingClientRect();
        if (r.bottom > innerHeight) scrollBy(0, r.bottom - innerHeight + 4);
      });
      expect(
        await target.evaluate((e) => getComputedStyle(e).touchAction),
      ).toBe("none");
      const box = (await target.boundingBox())!;
      const before = await shown(target);
      const scroll = await page.evaluate(() => scrollY);
      await swipeAt(
        page,
        box.x + box.width / 2,
        box.y + box.height / 2 + 40,
        -80,
      );
      await expect.poll(() => shown(target)).not.toBe(before);
      expect(await page.evaluate(() => scrollY)).toBe(scroll);
    }
  }
  // The page around the drawings still scrolls: a point in view below the
  // navigation with a fingertip's clearance (10px) from every drawing and
  // control. Chromium gives a touch within a few pixels of a drawing to it.
  await nav.getByRole("button", { name: "Drawing", exact: true }).click();
  const bar = (await nav.boundingBox())!;
  const point = await page.evaluate(
    ([selector, top]) => {
      const page = (x: number, y: number) => {
        const e = document.elementFromPoint(x, y);
        return (
          e &&
          !e.closest(selector) &&
          !e.closest("button, input, select, textarea, a, label, summary")
        );
      };
      for (let y = innerHeight - 12; y > top + 12; y -= 2)
        for (const x of [innerWidth / 2, innerWidth / 8, (7 * innerWidth) / 8])
          if (
            [
              [0, 0],
              [10, 0],
              [-10, 0],
              [0, 10],
              [0, -10],
            ].every(([dx, dy]) => page(x + dx, y + dy))
          )
            return [x, y] as const;
      return null;
    },
    [`:is(${targets.join(", ")})`, bar.y + bar.height] as const,
  );
  expect(point).not.toBeNull();
  const scroll = await page.evaluate(() => scrollY);
  await swipeAt(page, point![0], point![1]);
  await expect
    .poll(() => page.evaluate(() => scrollY))
    .toBeGreaterThan(scroll + 30);
}

for (const kind of kinds)
  test(`${kind.name} drawings take a phone's first drag with no mode to enter`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(kind.path);
    if (kind.preset) await choosePreset(page, { label: kind.preset });
    const nav = page.getByRole("navigation", { name: "Notebook sections" });
    // Two places to go, and nothing to switch on first.
    await expect(nav.getByRole("button")).toHaveText(["Drawing", "Controls"]);
    await expect(nav).not.toContainText(/adjust|swipe/i);
    await directGestures(page, kind.targets);
    // Views stacked one above another keep a band of page a finger can
    // swipe (44px) between them.
    if (kind.stacked) {
      const boxes = await page
        .locator(`.app:visible :is(${kind.targets.join(", ")})`)
        .evaluateAll((all) => all.map((e) => e.getBoundingClientRect()));
      expect(boxes.length).toBeGreaterThan(1);
      for (let i = 1; i < boxes.length; i++)
        expect(boxes[i].top - boxes[i - 1].bottom).toBeGreaterThanOrEqual(44);
    }

    // A replaced study's drawing answers at once too.
    await choosePreset(page, { label: kind.next });
    if (kind.preset) await choosePreset(page, { label: kind.preset });
    await directGestures(page, kind.targets);

    // So does one shown again after the phone is turned and back.
    await page.setViewportSize({ width: 844, height: 390 });
    await settledDrawing(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await directGestures(page, kind.targets);

    // And after a journey over the notebook returns to it.
    if (kind.journey) {
      await examplesButton(page).click();
      await page
        .getByRole("dialog", { name: "Notebook examples" })
        .getByRole("button", { name: kind.journey, exact: true })
        .click();
      const journey = page.getByRole("dialog", { name: kind.journey });
      await journey
        .getByRole("button", { name: "Return to my study", exact: true })
        .click();
      await expect(journey).toBeHidden();
      await directGestures(page, kind.targets);
    }
  });

// A small phone held sideways keeps the single page and its navigation, so
// a drawing taller than the screen below the navigation would leave nothing
// to swipe. Each one is no taller than that, less a strip of page.
for (const kind of kinds)
  test(`${kind.name} drawings leave page to swipe on a small phone held sideways`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 667, height: 375 });
    await page.goto(kind.path);
    if (kind.preset) await choosePreset(page, { label: kind.preset });
    await settledDrawing(page);
    const nav = page.getByRole("navigation", { name: "Notebook sections" });
    const room = 375 - (await nav.boundingBox())!.height;
    for (const target of await page
      .locator(`.app:visible :is(${kind.targets.join(", ")})`)
      .all()) {
      const box = (await target.boundingBox())!;
      expect(box.height).toBeLessThanOrEqual(room - 48);
      // Not a letterbox: a drawing keeps the page's proportions or is wider.
      expect(box.width / box.height).toBeGreaterThan(1000 / 760 - 0.02);
    }
    await directGestures(page, kind.targets);
  });

for (const [path, fieldName, value, drawing] of [
  ["/", "y(t)", "4*sin(t)", "#artwork"],
  ["/?study=3d", "Tangent reach L", "3", "#spatial-artwork"],
  ["/?study=4d", "xw angle", "0.7", "#tesseract-artwork"],
] as const)
  test(`mobile editing returns to the drawing and the same control in ${path}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    const nav = page.getByRole("navigation", { name: "Notebook sections" });
    const controls = nav.getByRole("button", { name: "Controls", exact: true });
    const picture = nav.getByRole("button", { name: "Drawing", exact: true });
    await expect(nav).toBeInViewport();
    await controls.click();
    const field = page.getByRole("textbox", { name: fieldName, exact: true });
    await field.fill(value);
    await field.press("Tab");
    await field.evaluate((e) => e.scrollIntoView({ block: "center" }));
    expect((await page.locator("aside").boundingBox())!.y).toBeLessThan(0);
    const before = (await field.boundingBox())!.y;
    await expect(nav).toBeInViewport();
    await picture.click();
    await expect(page.locator(drawing)).toBeInViewport({ ratio: 1 });
    expect(
      (await page.locator(drawing).boundingBox())!.y,
    ).toBeGreaterThanOrEqual((await nav.boundingBox())!.height);
    await expect(picture).toHaveAttribute("aria-current", "location");
    await controls.click();
    await expect(field).toHaveValue(value);
    await expect(field).toBeInViewport();
    expect(Math.abs((await field.boundingBox())!.y - before)).toBeLessThan(2);
    await expect(controls).toHaveAttribute("aria-current", "location");
    // A second round trip must not replace the remembered position with the
    // top of the controls, or reset an edited study.
    await picture.click();
    await controls.click();
    expect(Math.abs((await field.boundingBox())!.y - before)).toBeLessThan(2);
    await expect(field).toHaveValue(value);

    // Playback's automatic jump must also leave the drawing below the
    // navigation, with its own controls still docked at the bottom.
    await page
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Pause", exact: true }),
    ).toBeVisible();
    expect(
      (await page.locator(drawing).boundingBox())!.y,
    ).toBeGreaterThanOrEqual((await nav.boundingBox())!.height);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
  });

test("desktop keeps its independent sidebar without mobile navigation", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("navigation", { name: "Notebook sections" }),
  ).toBeHidden();
  const drawing = page.locator(".plot-wrap");
  const before = await drawing.boundingBox();
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .scrollIntoViewIfNeeded();
  expect(await drawing.boundingBox()).toEqual(before);
});

test("the drawing shortcut fits a short phone screen in every notebook", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  for (const path of ["/", "/?study=3d", "/?study=4d"]) {
    await page.goto(path);
    await expect(
      page.locator(path === "/?study=3d" ? ".spatial-stage" : ".plot-wrap"),
    ).toHaveAttribute("aria-busy", "false");
    await page.getByRole("button", { name: "Drawing", exact: true }).click();
    await expect(page.locator(".plot-wrap")).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
  }
});

test("mobile navigation stays at the top of a visual viewport the keyboard panned", async ({
  page,
}) => {
  const keyboard = await scriptedKeyboard(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Notebook sections" });
  await nav.getByRole("button", { name: "Controls", exact: true }).click();
  const samples = page.getByRole("spinbutton", {
    name: "Numerical samples",
    exact: true,
  });
  await samples.scrollIntoViewIfNeeded();
  const top = async () => (await nav.boundingBox())!.y;
  expect(await top()).toBe(0);
  // Keyboard open: the screen now begins 260px down the layout viewport.
  await samples.focus();
  await keyboard(260, 420);
  await expect.poll(top).toBe(260);
  // Closed, but left panned, as iOS sometimes does until the next scroll.
  await samples.blur();
  await keyboard(110, 844);
  await expect.poll(top).toBe(110);
  // The reader still knows where they are.
  const controls = nav.getByRole("button", { name: "Controls", exact: true });
  await expect(controls).toHaveAttribute("aria-current", "location");
  // A round trip to the drawing returns to the same place on the screen.
  const before = (await samples.boundingBox())!.y;
  await nav.getByRole("button", { name: "Drawing", exact: true }).click();
  const bar = (await nav.boundingBox())!;
  const frame = (await page.locator(".plot-wrap").boundingBox())!;
  expect(frame.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  expect(frame.y + frame.height).toBeLessThanOrEqual(110 + 844);
  await controls.click();
  expect((await samples.boundingBox())!.y).toBeCloseTo(before, 0);
  // Controls that begin under the panned navigation are the current section.
  await page
    .locator("aside")
    .evaluate((e) => scrollBy(0, e.getBoundingClientRect().top - 150));
  await expect(controls).toHaveAttribute("aria-current", "location");
  await keyboard(0, 844);
  await expect.poll(top).toBe(0);
  // With no field edited since, an offset is the page bouncing past its end,
  // which the navigation rides with the page as before.
  await keyboard(140, 844);
  await page.waitForTimeout(200);
  expect(await top()).toBe(0);
  await keyboard(0, 844);
  // Pinch zoom keeps the browser's own behavior, even while editing.
  await samples.focus();
  await page.evaluate(() => {
    const viewport = window.visualViewport as unknown as { scale: number };
    viewport.scale = 2;
  });
  await keyboard(200, 422);
  await expect.poll(top).toBe(0);
});

// Dismissing the keyboard, iOS returns the screen to the top at once but
// goes on reporting the old offset until its next viewport event (measured
// on an iPhone: 93px for a moment after the blur). The navigation returns
// with the screen rather than following the stale offset; only an offset
// still reported after the blur, as when iOS leaves the screen panned, moves
// it again. Moving between fields never lets it go.
test("mobile navigation returns with the screen when the keyboard is dismissed", async ({
  page,
}) => {
  const keyboard = await scriptedKeyboard(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Notebook sections" });
  await nav.getByRole("button", { name: "Controls", exact: true }).click();
  const field = (name: string) =>
    page.getByRole("spinbutton", { name, exact: true });
  await field("Numerical samples").scrollIntoViewIfNeeded();
  const top = async () => (await nav.boundingBox())!.y;
  await field("Numerical samples").focus();
  await keyboard(195, 447);
  await expect.poll(top).toBe(195);
  await keyboard(93, 447);
  await expect.poll(top).toBe(93);
  // To another field, with the keyboard still open.
  const next = page.locator(".app:visible aside input[type=text]").first();
  await next.focus();
  expect(await top()).toBe(93);
  // Dismissed: the offset still reads 93, with no event yet.
  await next.blur();
  await expect.poll(top, { timeout: 300 }).toBe(0);
  await keyboard(0, 796);
  expect(await top()).toBe(0);
});

for (const [name, offsetTop, fieldTop] of [
  // The keyboard covers a field near the bottom of the screen.
  ["below the keyboard", 0, 700],
  // The visual viewport panned down past a field, under the navigation.
  ["above a panned screen", 300, 330],
] as const)
  test(`a field focused ${name} is brought into the space left for it`, async ({
    page,
  }) => {
    const keyboard = await scriptedKeyboard(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Notebook sections" });
    const field = page.getByRole("textbox", { name: "x(t)", exact: true });
    await expect(field).toBeVisible();
    await field.evaluate((e, y) => {
      scrollBy(0, e.getBoundingClientRect().top - y);
    }, fieldTop);
    expect((await field.boundingBox())!.y).toBeCloseTo(fieldTop, 0);
    await field.focus();
    await keyboard(offsetTop, 420);
    const visible = async () => {
      const box = (await field.boundingBox())!;
      const bar = (await nav.boundingBox())!;
      return (
        box.y >= bar.y + bar.height && box.y + box.height <= offsetTop + 420
      );
    };
    await expect.poll(visible).toBe(true);
    // The label stays with the field it names.
    const label = (await page
      .locator("label", { hasText: /^x\(t\)$/ })
      .boundingBox())!;
    const bar = (await nav.boundingBox())!;
    expect(label.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    // Later viewport changes, as the reader scrolls on, do not pull it back.
    await page.waitForTimeout(1200);
    await page.evaluate(() => scrollBy(0, 400));
    const moved = (await field.boundingBox())!.y;
    await keyboard(offsetTop, 430);
    await page.waitForTimeout(300);
    expect((await field.boundingBox())!.y).toBe(moved);
  });

test("the browser's own reveal of a focused field leaves room for the navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  // A notebook hidden by switching away keeps its bar mounted but empty;
  // returning must still leave room for the visible one.
  await page.getByRole("radio", { name: "3D studies" }).click();
  await expect(page.locator(".spatial-stage")).toBeVisible();
  await page.getByRole("radio", { name: "2D studies" }).click();
  const nav = page.getByRole("navigation", { name: "Notebook sections" });
  await nav.getByRole("button", { name: "Controls", exact: true }).click();
  const field = page.getByRole("textbox", { name: "x(t)", exact: true });
  const bar = (await nav.boundingBox())!;
  // Tuck the field under the navigation, then focus it as a tap would. The
  // browser's scroll, before any correction of ours, must clear the bar and
  // show the label, so the field moves once rather than twice.
  const label = await field.evaluate((e, y) => {
    scrollBy(0, e.getBoundingClientRect().top - y);
    e.focus();
    return e.closest(".field")!.querySelector("label")!.getBoundingClientRect()
      .top;
  }, bar.height / 2);
  expect(label).toBeGreaterThanOrEqual(bar.y + bar.height);
});

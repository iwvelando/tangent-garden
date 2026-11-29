// Runs in the preview's browser. Hash the definition the drawing actually
// shows, including the opening options the gallery includes in its fingerprint.
function thumbnailState({ notebook, expected, diagnostics = false }) {
  const stage = document.querySelector(
    { "2d": ".plot-wrap", "3d": ".spatial-stage", "4d": ".tesseract-stage" }[
      notebook
    ],
  );
  const busy = stage?.getAttribute("aria-busy") ?? null;
  if (!diagnostics && busy !== "false") return false;
  // A 2D example's definition, with its probe and stopped rays
  // when it has them.
  const planar = (wrap, desc) => {
    if (!wrap || !desc) return undefined;
    if (wrap.dataset.family) {
      const { family, ...config } = JSON.parse(desc);
      desc = JSON.stringify(config);
    }
    return wrap.dataset.probe ||
      wrap.dataset.stop ||
      wrap.dataset.family ||
      wrap.dataset.openingLayers
      ? `{"config":${desc}${wrap.dataset.probe ? `,"probe":${wrap.dataset.probe}` : ""}${wrap.dataset.stop ? `,"stop":${wrap.dataset.stop}` : ""}${wrap.dataset.family ? `,"family":${wrap.dataset.family}` : ""}${wrap.dataset.openingLayers ? `,"layers":${wrap.dataset.openingLayers}` : ""}}`
      : desc;
  };
  const data = stage?.dataset;
  const text =
    notebook === "4d"
      ? data?.config &&
        (data.opening
          ? `{"config":${data.config},${data.opening.slice(1)}`
          : data.config)
      : notebook === "3d"
        ? data?.config &&
          (data.cut ||
          data.sight ||
          data.projection ||
          data.opening ||
          data.probe ||
          data.layers ||
          data.family
            ? `{"config":${data.config}${data.cut ? `,"cut":${data.cut}` : ""}${data.sight ? `,"sight":${data.sight}` : ""}${data.projection ? `,"projection":"${data.projection}"` : ""}${data.lensAngle ? `,"lensAngle":${data.lensAngle}` : ""}${data.opening ? `,"view":${data.opening}` : ""}${data.probe ? `,"probe":${data.probe}` : ""}${data.layers ? `,"layers":${data.layers}` : ""}${data.family ? `,"family":${data.family}` : ""}}`
            : data.config)
        : planar(stage, document.querySelector("#artwork > desc")?.textContent);
  let h = 0x811c9dc5;
  for (const c of text ?? "") {
    h ^= c.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const observed = text ? h.toString(16).padStart(8, "0") : null;
  return diagnostics ? { busy, observed } : observed === expected;
}

export async function waitForThumbnail(
  page,
  notebook,
  example,
  timeout = 60_000,
) {
  const expected = example.fingerprint;
  try {
    await page.waitForFunction(
      thumbnailState,
      { notebook, expected },
      { timeout },
    );
  } catch (cause) {
    const state = await page
      .waitForFunction(
        thumbnailState,
        { notebook, diagnostics: true },
        { timeout: 2000 },
      )
      .then((handle) => handle.jsonValue())
      .catch(() => null);
    throw new Error(
      `Thumbnail ${notebook}/${example.exampleSlug}: aria-busy=${state?.busy ?? "unavailable"}, expected=${expected}, observed=${state?.observed ?? "unavailable"}`,
      { cause },
    );
  }
}

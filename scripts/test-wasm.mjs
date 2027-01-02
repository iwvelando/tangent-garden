import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { checkFourierFit } from "./fourier-fit-checks.mjs";
import { createServer } from "vite";
await import("../public/wasm_exec.js");
// The page's own code to put a result's lifted arrays back.
const vite = await createServer({ logLevel: "silent", server: { ws: false } });
const { restore } = await vite.ssrLoadModule("/web/lifted.ts");
const { presets } = await vite.ssrLoadModule("/web/presets.ts");
const { spatialPresets } = await vite.ssrLoadModule("/web/spatial/presets.ts");
const { studySurface, surfaceRequest } = await vite.ssrLoadModule(
  "/web/surfaces/model.ts",
);
const { tesseractPresets } = await vite.ssrLoadModule(
  "/web/tesseract/presets.ts",
);
const { presetStudy: tesseractStudyOf } = await vite.ssrLoadModule(
  "/web/tesseract/link.ts",
);
const { fourSource, defaultFramework } = await vite.ssrLoadModule(
  "/web/tesseract/four-print.ts",
);
const { sectionRequest, defaultSectionPhysical } = await vite.ssrLoadModule(
  "/web/sections/model.ts",
);
const { recursiveRequest, defaultRecursivePhysical } = await vite.ssrLoadModule(
  "/web/recursive-solid/model.ts",
);
const { oloidPrintRequest, defaultOloidPhysical } = await vite.ssrLoadModule(
  "/web/oloid/physical.ts",
);
const { zoetropePrintRequest, defaultZoetropePhysical } =
  await vite.ssrLoadModule("/web/zoetrope/physical.ts");
const { defaultZoetrope } = await vite.ssrLoadModule("/web/zoetrope/model.ts");
const {
  pathSolidRequest,
  defaultPathPhysical,
  frameworkPathSource,
  spatialPathSource,
} = await vite.ssrLoadModule("/web/paths/model.ts");
const { defaultFlightPhysical, flightRun } = await vite.ssrLoadModule(
  "/web/paths/flight.ts",
);
const { defaultFamilyPhysical, familyEntry } = await vite.ssrLoadModule(
  "/web/paths/family.ts",
);
const { escapeRelief, recursiveRelief, fractalSourceOf, fractalSteps } =
  await vite.ssrLoadModule("/web/relief/fractal.ts");
const { fractalRequest, defaultRelief } = await vite.ssrLoadModule(
  "/web/relief/model.ts",
);
await vite.close();
// The Go engine's scale and translation tests read a copy of the presets'
// configurations (engine/scale_test.go has the command that regenerates it).
assert.deepEqual(
  JSON.parse(readFileSync("engine/testdata/presets.json", "utf8")),
  JSON.parse(
    JSON.stringify(presets.map(({ title, config }) => ({ title, config }))),
  ),
  "engine/testdata/presets.json is out of date: regenerate it",
);
// A result's large numeric arrays arrive as a Float64Array beside its JSON,
// with the places they go back as JSON (cmd/wasm/lift); a refusal is JSON
// alone.
function lifted(reply) {
  assert.ok(reply.lifted.floats instanceof Float64Array);
  const places = JSON.parse(reply.lifted.places);
  assert.ok(Array.isArray(places));
  return restore(JSON.parse(reply.json), reply.lifted);
}
const hyperResult = (reply) =>
  typeof reply === "string" ? JSON.parse(reply) : lifted(reply);
// A planar reply likewise: a refusal is JSON alone, a result lifted.
const planar = hyperResult;
// The bytes a reply sends to the page.
const replyBytes = (reply) =>
  typeof reply === "string"
    ? Buffer.byteLength(reply)
    : Buffer.byteLength(reply.json) + reply.lifted.floats.buffer.byteLength;
const go = new globalThis.Go();
const { instance } = await WebAssembly.instantiate(
  readFileSync("public/engine.wasm"),
  go.importObject,
);
void go.run(instance);
checkFourierFit(hyperResult);
// A harmonic study's chain at every sample is a separate, typed, on-demand
// reply, in the bits of the study's own positions.
{
  const study = {
    format: "harmonic",
    construction: "none",
    samples: 1200,
    lines: 48,
    harmonic: {
      center: { x: 0.5, y: 0, z: -1 },
      min: 0,
      max: 2 * Math.PI,
      terms: [
        {
          frequency: 2,
          cosine: { x: 2, y: 0, z: 0 },
          sine: { x: 0, y: 2, z: 0 },
        },
        {
          frequency: -3,
          cosine: { x: 0.75, y: 0, z: 0.2 },
          sine: { x: 0, y: 0.75, z: 0 },
        },
      ],
    },
  };
  const raw = globalThis.tangentGardenHarmonicChains(JSON.stringify(study));
  assert.equal(typeof raw, "object", "chains must use typed transport");
  assert.equal(raw.lifted.floats.length, 1201 * 3 * 3);
  assert.ok(replyBytes(raw) < raw.lifted.floats.byteLength + 1024);
  const track = lifted(raw);
  assert.equal(track.samples, 1200);
  assert.equal(track.terms, 2);
  assert.equal(track.points.length, 1201 * 3);
  const refused = JSON.parse(
    globalThis.tangentGardenHarmonicChains(
      JSON.stringify({ ...study, samples: 12 }),
    ),
  );
  assert.match(refused.error, /240–4800/);
  assert.match(
    globalThis.tangentGardenHarmonicChains("not json"),
    /error/,
    "an unreadable request is refused",
  );
  assert.match(
    globalThis.tangentGardenHarmonicChains("x".repeat(524289)),
    /too large/,
  );
}
// A spatial fit caches its source; a count-only request selects from it. Its
// outline leaves the JSON, as every spatial array does.
{
  const call = (q) => {
    const raw = globalThis.tangentGardenSpatialFit(JSON.stringify(q));
    return typeof raw === "string" ? JSON.parse(raw) : lifted(raw);
  };
  const source = {
    format: "torus",
    p: 2,
    q: 3,
    radius: 2,
    tube: 0.75,
  };
  const raw = globalThis.tangentGardenSpatialFit(
    JSON.stringify({ source, parameter: "source", count: 8 }),
  );
  assert.equal(typeof raw, "object", "a spatial fit must use typed transport");
  assert.ok(raw.lifted.floats.length > 300);
  assert.ok(replyBytes(raw) < raw.lifted.floats.byteLength + 8192);
  const first = lifted(raw);
  assert.equal(first.available, 4);
  assert.deepEqual(
    first.curve.terms.map((t) => t.frequency),
    [2, 3, 1, 5],
  );
  assert.ok(first.rms < 1e-12);
  assert.ok(first.outline.points.length > 100);
  // The knot's own reach: its widest points leave the torus at R + r.
  assert.ok(first.bounds.radius > 2.74 && first.bounds.radius < 3.2);
  const next = call({ count: 2 });
  assert.equal(next.curve.terms.length, 2);
  assert.equal(next.outline, undefined, "the outline returns only once");
  assert.ok(next.rms > 0.1);
  assert.match(call({ count: 9 }).error, /1–8/);
  // An open source returns its outline alone, lifted, and replaces the fit
  // before it with none: a count has nothing to select from.
  const helix = {
    format: "parametric",
    curve: { x: "cos(t)", y: "sin(t)", z: "t/4", min: 0, max: 6, a: 0 },
  };
  const open = call({ source: helix, parameter: "source", count: 8 });
  assert.equal(open.error, undefined);
  assert.equal(open.curve, undefined, "an open source is not fitted");
  assert.equal(open.outline.open, true);
  assert.equal(open.outline.closing, undefined);
  const ends = open.outline.points;
  assert.ok(Math.abs(ends.at(-1).z - ends[0].z - 1.5) < 1e-12);
  assert.match(call({ count: 2 }).error, /source/);
  // Closing it fits the same outline with its segment back to the start.
  const closed = call({
    source: helix,
    parameter: "source",
    count: 8,
    close: true,
  });
  assert.ok(
    Math.abs(closed.joined - Math.hypot(Math.cos(6) - 1, Math.sin(6), 1.5)) <
      1e-12,
  );
  assert.equal(closed.outline.closing, ends.length - 1);
  assert.deepEqual(closed.outline.points.slice(0, -1), ends);
  assert.deepEqual(closed.outline.points.at(-1), ends[0]);
  assert.equal(call({ count: 3 }).curve.terms.length, 3);
  // A failed replacement invalidates the fit before it.
  const gap = call({
    source: { ...helix, curve: { ...helix.curve, z: "sqrt(sin(t+0.3))" } },
    parameter: "source",
    count: 8,
    close: true,
  });
  assert.match(gap.error, /gap/);
  assert.match(call({ count: 2 }).error, /source/);
  assert.match(globalThis.tangentGardenSpatialFit(" ".repeat(524289)), /large/);
}
// Complex loom uses the same lifted transport as spatial/4D replies.
{
  const q = {
    map: "square",
    source: { kind: "rosette", count: 8, input: "curve", radius: 1 },
    samples: 32,
    tolerance: 0.001,
    selected: 0,
    parameter: Math.PI,
  };
  const raw = globalThis.tangentGardenLoom(JSON.stringify(q));
  assert.equal(typeof raw, "object", "loom geometry must use typed transport");
  assert.ok(raw.lifted.floats.length > 0);
  const r = lifted(raw);
  assert.equal(r.members.length, 8);
  assert.deepEqual(r.marker.source, { x: 0, y: 0 });
  assert.equal(r.marker.critical, true);
  for (const m of r.members) {
    assert.ok(m.source.length >= 32);
    assert.equal(m.source.length, m.at.length);
    for (let i = 0; i < m.source.length; i++) {
      const p = m.source[i],
        w = m.image[i];
      if (!p) continue;
      assert.ok(w);
      assert.ok(Math.abs(w.x - (p.x * p.x - p.y * p.y)) < 1e-12);
      assert.ok(Math.abs(w.y - 2 * p.x * p.y) < 1e-12);
    }
  }
  const marker = JSON.parse(
    globalThis.tangentGardenLoomPoint(JSON.stringify(q)),
  );
  assert.deepEqual(marker.marker, r.marker);
  assert.equal(
    JSON.parse(
      globalThis.tangentGardenLoom(
        JSON.stringify({ ...q, source: { ...q.source, count: 33 } }),
      ),
    ).field,
    "source.count",
  );
  for (const map of ["mobius", "joukowski"]) {
    const request = {
      ...q,
      map,
      mapParameter: map === "mobius" ? 0.5 : 1,
      exclusionRadius: 0.025,
    };
    const raw = globalThis.tangentGardenLoom(JSON.stringify(request));
    assert.equal(typeof raw, "object");
    const result = lifted(raw);
    assert.ok(
      result.members.some((m) =>
        m.intervals.some((g) => g.reason === "excluded"),
      ),
    );
    assert.deepEqual(
      JSON.parse(globalThis.tangentGardenLoomPoint(JSON.stringify(request)))
        .marker,
      result.marker,
    );
    let drawn = 0,
      gaps = 0;
    for (const m of result.members) {
      assert.equal(m.source.length, m.image.length);
      for (let i = 0; i < m.at.length; i++) {
        const p = m.source[i],
          w = m.image[i];
        if (!w) {
          gaps++;
          continue;
        }
        assert.ok(p);
        drawn++;
        const x = map === "mobius" ? 1 - 0.5 * p.x : p.x,
          y = map === "mobius" ? -0.5 * p.y : p.y,
          d = x * x + y * y;
        const expected =
          map === "mobius"
            ? {
                x: ((p.x - 0.5) * x + p.y * y) / d,
                y: (p.y * x - (p.x - 0.5) * y) / d,
              }
            : { x: p.x + p.x / d, y: p.y - p.y / d };
        assert.ok(Math.hypot(w.x - expected.x, w.y - expected.y) < 1e-9);
      }
    }
    assert.ok(drawn > 32 && gaps > 0);
    assert.equal(
      JSON.parse(
        globalThis.tangentGardenLoom(
          JSON.stringify({ ...request, exclusionRadius: 0 }),
        ),
      ).field,
      "exclusionRadius",
    );
  }
  // The general Möbius map: (az+b)/(cz+d) in complex arithmetic written
  // here, its pole reported with the result, the identity at s = 0 and the
  // conditioning refusal on its own field.
  {
    const coefficients = {
      a: { x: 2, y: 1 },
      b: { x: 0, y: -1 },
      c: { x: 0, y: -1 },
      d: { x: 2, y: 1 },
    };
    const request = {
      ...q,
      map: "fractional",
      coefficients,
      mapParameter: 1,
      exclusionRadius: 0.025,
      source: { ...q.source, kind: "concentric", radius: 2.4 },
    };
    const raw = globalThis.tangentGardenLoom(JSON.stringify(request));
    assert.equal(typeof raw, "object");
    const result = lifted(raw);
    assert.deepEqual(result.pole, { x: 1, y: -2 });
    const mul = (u, v) => ({
      x: u.x * v.x - u.y * v.y,
      y: u.x * v.y + u.y * v.x,
    });
    const add = (u, v) => ({ x: u.x + v.x, y: u.y + v.y });
    let drawn = 0;
    for (const m of result.members)
      for (let i = 0; i < m.at.length; i++) {
        const p = m.source[i],
          w = m.image[i];
        if (!p || !w) continue;
        drawn++;
        const n = add(mul(coefficients.a, p), coefficients.b),
          d = add(mul(coefficients.c, p), coefficients.d),
          dd = d.x * d.x + d.y * d.y,
          want = {
            x: (n.x * d.x + n.y * d.y) / dd,
            y: (n.y * d.x - n.x * d.y) / dd,
          };
        assert.ok(
          Math.hypot(w.x - want.x, w.y - want.y) <
            1e-12 * Math.max(1, Math.hypot(want.x, want.y)),
        );
      }
    assert.ok(drawn > 8 * 32);
    assert.deepEqual(
      JSON.parse(globalThis.tangentGardenLoomPoint(JSON.stringify(request)))
        .marker,
      result.marker,
    );
    const identity = lifted(
      globalThis.tangentGardenLoom(
        JSON.stringify({ ...request, mapParameter: 0 }),
      ),
    );
    assert.equal(identity.pole, undefined);
    for (const m of identity.members) assert.deepEqual(m.image, m.source);
    assert.equal(
      JSON.parse(
        globalThis.tangentGardenLoom(
          JSON.stringify({
            ...request,
            coefficients: {
              ...coefficients,
              a: { x: 1, y: 0 },
              d: { x: -1, y: 0 },
            },
          }),
        ),
      ).field,
      "coefficients",
    );
    assert.equal(
      JSON.parse(
        globalThis.tangentGardenLoom(
          JSON.stringify({ ...request, mapParameter: 2 }),
        ),
      ).field,
      "mapParameter",
    );
  }
  // Powers: z^n against the polar form, the critical zero and degree refusal.
  for (const degree of [3, 6]) {
    const request = { ...q, map: "power", degree };
    const result = lifted(
      globalThis.tangentGardenLoom(JSON.stringify(request)),
    );
    assert.deepEqual(result.marker.image, { x: 0, y: 0 });
    assert.equal(result.marker.critical, true);
    let drawn = 0;
    for (const m of result.members)
      for (let i = 0; i < m.at.length; i++) {
        const p = m.source[i],
          w = m.image[i];
        assert.ok(p && w);
        drawn++;
        const r = Math.hypot(p.x, p.y) ** degree,
          a = degree * Math.atan2(p.y, p.x);
        assert.ok(
          Math.hypot(w.x - r * Math.cos(a), w.y - r * Math.sin(a)) <
            1e-12 * Math.max(r, 1),
        );
      }
    assert.ok(drawn > 8 * 32);
    assert.deepEqual(
      JSON.parse(globalThis.tangentGardenLoomPoint(JSON.stringify(request)))
        .marker,
      result.marker,
    );
    // Its map parameter s crosses the bridge as fold: at s = 0 the frame is
    // the identity; at s = ½ zero is regular, and the critical points lie
    // where zⁿ⁻¹ = −1/n; s = 1 is the power.
    const identity = lifted(
      globalThis.tangentGardenLoom(JSON.stringify({ ...request, fold: 0 })),
    );
    for (const m of identity.members)
      for (let i = 0; i < m.at.length; i++)
        assert.deepEqual(m.image[i], m.source[i]);
    const half = lifted(
      globalThis.tangentGardenLoom(JSON.stringify({ ...request, fold: 0.5 })),
    );
    assert.deepEqual(half.marker.image, { x: 0, y: 0 });
    assert.equal(half.marker.critical, false);
    const critical = JSON.parse(
      globalThis.tangentGardenLoomPoint(
        JSON.stringify({
          ...request,
          fold: 0.5,
          source: {
            ...request.source,
            kind: "concentric",
            count: 1,
            radius: (1 / degree) ** (1 / (degree - 1)),
          },
          parameter: Math.PI / (degree - 1),
        }),
      ),
    ).marker;
    assert.equal(critical.critical, true);
    assert.deepEqual(
      lifted(
        globalThis.tangentGardenLoom(JSON.stringify({ ...request, fold: 1 })),
      ),
      result,
    );
    assert.equal(
      JSON.parse(
        globalThis.tangentGardenLoom(JSON.stringify({ ...request, fold: 2 })),
      ).field,
      "fold",
    );
  }
  assert.equal(
    JSON.parse(
      globalThis.tangentGardenLoom(
        JSON.stringify({ ...q, map: "power", degree: 7 }),
      ),
    ).field,
    "degree",
  );
  // Squaring ignores fold, whatever its value.
  assert.deepEqual(
    lifted(globalThis.tangentGardenLoom(JSON.stringify({ ...q, fold: 7 }))),
    r,
  );
  // The exponential: e^x(cos y, sin y), never critical, with the marker's
  // periodic translates in the point-only reply as in the full one.
  {
    const request = { ...q, map: "exp" };
    const result = lifted(
      globalThis.tangentGardenLoom(JSON.stringify(request)),
    );
    assert.deepEqual(result.marker.image, { x: 1, y: 0 });
    assert.equal(result.marker.critical, false);
    assert.equal(result.marker.translates.length, 8);
    for (const t of result.marker.translates) {
      assert.equal(t.x, 0);
      assert.ok(Math.abs(Math.sin(t.y)) < 1e-14 * Math.abs(t.y));
    }
    let drawn = 0;
    for (const m of result.members)
      for (let i = 0; i < m.at.length; i++) {
        const p = m.source[i],
          w = m.image[i];
        assert.ok(p && w);
        assert.equal(m.critical[i], false);
        drawn++;
        const r = Math.exp(p.x);
        assert.ok(
          Math.hypot(w.x - r * Math.cos(p.y), w.y - r * Math.sin(p.y)) <
            1e-13 * Math.max(r, 1),
        );
      }
    assert.ok(drawn > 8 * 32);
    assert.deepEqual(
      JSON.parse(globalThis.tangentGardenLoomPoint(JSON.stringify(request)))
        .marker,
      result.marker,
    );
    // Its map parameter s crosses the bridge as wrap: at s = 0 the frame is
    // the identity, with no shared-image point; at s = ½ zero maps to s and
    // shares it with 4πik, k = ±1 … ±4; s = 1 is the exponential.
    const identity = lifted(
      globalThis.tangentGardenLoom(JSON.stringify({ ...request, wrap: 0 })),
    );
    for (const m of identity.members) assert.deepEqual(m.image, m.source);
    assert.deepEqual(identity.marker.image, { x: 0, y: 0 });
    assert.equal(identity.marker.translates, undefined);
    const half = lifted(
      globalThis.tangentGardenLoom(JSON.stringify({ ...request, wrap: 0.5 })),
    );
    assert.deepEqual(half.marker.image, { x: 0.5, y: 0 });
    assert.deepEqual(
      half.marker.translates.map((t) => [t.x, t.y / (4 * Math.PI)]),
      [-4, -3, -2, -1, 1, 2, 3, 4].map((k) => [0, k]),
    );
    assert.deepEqual(
      lifted(
        globalThis.tangentGardenLoom(JSON.stringify({ ...request, wrap: 1 })),
      ),
      result,
    );
    assert.equal(
      JSON.parse(
        globalThis.tangentGardenLoom(JSON.stringify({ ...request, wrap: 2 })),
      ).field,
      "wrap",
    );
  }
  // The composite exp(zⁿ): exp of the polar power, critical only at zero,
  // which maps to 1 with intermediate 0; its shared-image points are the
  // cube roots of 2πik, k = ±1 … ±4, the same in the point-only reply.
  {
    const request = { ...q, map: "exp-power", degree: 3 };
    const result = lifted(
      globalThis.tangentGardenLoom(JSON.stringify(request)),
    );
    assert.deepEqual(result.marker.image, { x: 1, y: 0 });
    assert.deepEqual(result.marker.intermediate, { x: 0, y: 0 });
    assert.equal(result.marker.critical, true);
    assert.equal(result.marker.translates.length, 8 * 3);
    for (const t of result.marker.translates) {
      const r = Math.hypot(t.x, t.y) ** 3,
        a = 3 * Math.atan2(t.y, t.x);
      assert.ok(Math.abs(r * Math.cos(a)) < 1e-12 * r);
      assert.ok(Math.abs(Math.sin(r * Math.sin(a))) < 1e-12 * r);
    }
    let drawn = 0;
    for (const m of result.members)
      for (let i = 0; i < m.at.length; i++) {
        const p = m.source[i],
          w = m.image[i];
        assert.ok(p && w);
        assert.equal(m.critical[i], p.x === 0 && p.y === 0);
        drawn++;
        const r = Math.hypot(p.x, p.y) ** 3,
          a = 3 * Math.atan2(p.y, p.x),
          e = Math.exp(r * Math.cos(a));
        assert.ok(
          Math.hypot(
            w.x - e * Math.cos(r * Math.sin(a)),
            w.y - e * Math.sin(r * Math.sin(a)),
          ) <
            1e-12 * Math.max(e, 1),
        );
      }
    assert.ok(drawn > 8 * 32);
    assert.deepEqual(
      JSON.parse(globalThis.tangentGardenLoomPoint(JSON.stringify(request)))
        .marker,
      result.marker,
    );
    assert.equal(
      JSON.parse(
        globalThis.tangentGardenLoom(JSON.stringify({ ...request, degree: 1 })),
      ).field,
      "degree",
    );
    // Its map parameter s crosses the bridge as wrap: at s = 0 the frame is
    // the power map, at s = ½ zero maps to s, and s = 1 is the composite.
    const power = lifted(
      globalThis.tangentGardenLoom(
        JSON.stringify({ ...request, map: "power" }),
      ),
    );
    assert.deepEqual(
      lifted(
        globalThis.tangentGardenLoom(JSON.stringify({ ...request, wrap: 0 })),
      ).members,
      power.members,
    );
    const half = lifted(
      globalThis.tangentGardenLoom(JSON.stringify({ ...request, wrap: 0.5 })),
    );
    assert.deepEqual(half.marker.image, { x: 0.5, y: 0 });
    assert.deepEqual(
      lifted(
        globalThis.tangentGardenLoom(JSON.stringify({ ...request, wrap: 1 })),
      ),
      result,
    );
    assert.equal(
      JSON.parse(
        globalThis.tangentGardenLoom(JSON.stringify({ ...request, wrap: 2 })),
      ).field,
      "wrap",
    );
  }
  // A derived path: the ellipse (2 cos t, 3 sin t)'s evolute, with its base
  // curve as lifted points beside the member and the base point on the
  // marker; its refused settings name their own fields.
  {
    const request = {
      ...q,
      source: {
        kind: "curve",
        input: "evolute",
        curve: {
          format: "parametric",
          x: "2*cos(t)",
          y: "3*sin(t)",
          min: 0,
          max: 2 * Math.PI,
        },
        pole: { x: 0, y: 0 },
        distance: 0.5,
      },
      parameter: 0,
    };
    const raw = globalThis.tangentGardenLoom(JSON.stringify(request));
    assert.equal(typeof raw, "object");
    const result = lifted(raw);
    assert.equal(result.members[0].name, "Evolute");
    assert.ok(result.base.points.length >= 32);
    assert.equal(result.base.points.length, result.base.at.length);
    for (let i = 0; i < result.base.at.length; i++) {
      const t = result.base.at[i],
        p = result.base.points[i];
      assert.ok(
        Math.hypot(p.x - 2 * Math.cos(t), p.y - 3 * Math.sin(t)) < 1e-14,
      );
    }
    for (let i = 0; i < result.members[0].at.length; i++) {
      const t = result.members[0].at[i],
        p = result.members[0].source[i];
      assert.ok(
        Math.hypot(
          p.x + 2.5 * Math.cos(t) ** 3,
          p.y - (5 / 3) * Math.sin(t) ** 3,
        ) < 1e-6,
      );
    }
    assert.ok(Math.abs(result.marker.source.x + 2.5) < 1e-6);
    assert.deepEqual(result.marker.base, { x: 2, y: 0 });
    assert.deepEqual(
      JSON.parse(globalThis.tangentGardenLoomPoint(JSON.stringify(request)))
        .marker,
      result.marker,
    );
    const offset = {
      ...request,
      source: { ...request.source, input: "offset", distance: 1e6 },
    };
    assert.equal(
      JSON.parse(globalThis.tangentGardenLoom(JSON.stringify(offset))).field,
      "source.distance",
    );
  }
  console.log(
    `Loom: typed paired geometry, correspondence and point-only bridge passed (${replyBytes(raw)} bytes)`,
  );
}
// Newton basins: a step's per-sample fields arrive as typed views beside
// its accounting, an orbit's points, bounds and residuals lifted, and a
// refusal names its field (engine/newton).
{
  const roots = [
    { id: 1, at: { x: -1, y: 0 } },
    { id: 2, at: { x: 1, y: 0 } },
  ];
  const step = {
    view: { center: { x: 0, y: 0 }, span: 4, width: 9, height: 7 },
    roots,
    iterations: 64,
    level: 1,
    start: 0,
    end: 0,
    allowance: 1e6,
    remaining: 1e8,
    band: { start: 0, end: 7 },
  };
  const raw = globalThis.tangentGardenNewton(JSON.stringify({ step }));
  assert.equal(typeof raw, "object", "newton steps must use typed transport");
  const r = JSON.parse(raw.json);
  assert.equal(r.count, 63);
  assert.equal(r.version, "newton/1");
  for (const k of ["index", "class", "iterate", "root", "period", "attempts"])
    assert.ok(
      raw.fields[k] instanceof Int32Array && raw.fields[k].length === 63,
      k,
    );
  assert.ok(raw.fields.smooth instanceof Float64Array);
  // Cayley: the left half converges to root 1, the right to root 2, and
  // the middle column, Re z = 0, never converges.
  for (let k = 0; k < r.count; k++) {
    const i = raw.fields.index[k] % 9;
    const want = i < 4 ? 1 : i > 4 ? 2 : 0;
    assert.equal(raw.fields.root[k], want, `sample ${raw.fields.index[k]}`);
  }
  assert.equal(r.disks.length, 2);
  assert.ok(r.disks[0].radius > 0.49 && r.disks[0].radius <= 0.5);
  // An orbit thrown far keeps its residuals; every root coincident gives an
  // infinite disk, which travels as null.
  const orbit = lifted(
    globalThis.tangentGardenNewton(
      JSON.stringify({
        orbit: { roots, start: { x: 2, y: 0 }, iterations: 64 },
      }),
    ),
  );
  assert.deepEqual(
    [orbit.sample.class, orbit.sample.root, orbit.sample.iterate],
    ["converged", 2, 1],
  );
  assert.deepEqual(orbit.points[1], { x: 1.25, y: 0 });
  assert.equal(orbit.residuals[0], 3);
  assert.equal(orbit.disk.id, 2);
  const same = lifted(
    globalThis.tangentGardenNewton(
      JSON.stringify({
        orbit: {
          roots: [
            { id: 1, at: { x: 0.5, y: 0 } },
            { id: 2, at: { x: 0.5, y: 0 } },
          ],
          start: { x: 3, y: 1 },
          iterations: 8,
        },
      }),
    ),
  );
  assert.equal(same.disk.radius, null);
  assert.deepEqual(same.disk.members, [1, 2]);
  for (const [field, request] of [
    ["roots", { step: { ...step, roots: roots.slice(0, 1) } }],
    [
      "roots.1.at.x",
      { step: { ...step, roots: [roots[0], { id: 2, at: { x: 5, y: 0 } }] } },
    ],
    ["iterations", { step: { ...step, iterations: 0 } }],
    ["start.x", { orbit: { roots, start: { x: 13, y: 0 }, iterations: 8 } }],
  ])
    assert.equal(
      JSON.parse(globalThis.tangentGardenNewton(JSON.stringify(request))).field,
      field,
    );
  console.log(
    `Newton basins: typed fields, lifted orbits and refusals passed (${replyBytes(raw)} bytes)`,
  );
}
// Recursive geometry: every node's points, parent, map and generation
// arrive as typed views beside the counts, levels and maps, and a refusal
// names its field (engine/recursive).
{
  const raw = globalThis.tangentGardenRecursive(
    JSON.stringify({ family: "koch", generation: 7 }),
  );
  assert.equal(
    typeof raw,
    "object",
    "recursive nodes must use typed transport",
  );
  const r = JSON.parse(raw.json);
  assert.equal(r.version, "recursive/1");
  assert.deepEqual([r.primitives, r.nodes, r.arity], [49152, 65535, 2]);
  assert.equal(r.levels.at(-1), r.nodes);
  assert.ok(
    raw.fields.points instanceof Float64Array &&
      raw.fields.points.length === 4 * r.nodes,
  );
  for (const k of ["parent", "map", "generation"])
    assert.ok(
      raw.fields[k] instanceof Int32Array && raw.fields[k].length === r.nodes,
      k,
    );
  assert.equal(r.bytes, 8 * 4 * r.nodes + 12 * r.nodes);
  // The last node is the closing segment's last piece, ending at the top
  // vertex, the third of its parent.
  const last = r.nodes - 1;
  assert.deepEqual(
    [raw.fields.points[4 * last + 2], raw.fields.points[4 * last + 3]],
    [0, 1],
  );
  assert.equal(raw.fields.map[last], 3);
  assert.equal(raw.fields.generation[last], 7);
  const s = globalThis.tangentGardenRecursive(
    JSON.stringify({ family: "sierpinski", generation: 1, ratio: 0.5 }),
  );
  assert.deepEqual(Array.from(s.fields.parent), [-1, 0, 0, 0]);
  assert.equal(JSON.parse(s.json).maps[2].b[0], Math.sqrt(3) / 4);
  for (const [field, request] of [
    ["family", { family: "fern", generation: 1 }],
    ["generation", { family: "sierpinski", generation: 14, ratio: 0.5 }],
    ["generation", { family: "koch", generation: 11 }],
    ["ratio", { family: "sierpinski", generation: 2, ratio: 0.6 }],
  ])
    assert.equal(
      JSON.parse(globalThis.tangentGardenRecursive(JSON.stringify(request)))
        .field,
      field,
    );
  console.log(
    `Recursive geometry: typed nodes, maps and refusals passed (${replyBytes(raw)} bytes)`,
  );
}
// The Apollonian garden uses the same lifted transport.
{
  const q = { seed: "-1,2,2,3", depth: 12, minRadius: 0.002, maxCircles: 5000 };
  const raw = globalThis.tangentGardenGarden(JSON.stringify(q));
  assert.equal(typeof raw, "object", "garden circles must use typed transport");
  const r = lifted(raw);
  assert.ok(r.curvature.length > 1000);
  for (const k of [
    "x",
    "y",
    "radius",
    "weightedX",
    "weightedY",
    "generation",
    "opposite",
    "parents",
  ])
    assert.equal(r[k].length, r.curvature.length, k);
  assert.deepEqual(
    [r.curvature[4], r.weightedX[4], r.weightedY[4], r.parents[4]],
    [15, 0, 4, [1, 2, 3]],
  );
  // Tangency to each generator survives the bridge.
  for (let i = 4; i < r.curvature.length; i++)
    for (const p of r.parents[i]) {
      const d = Math.hypot(r.x[i] - r.x[p], r.y[i] - r.y[p]);
      const want =
        r.curvature[p] < 0
          ? r.radius[p] - r.radius[i]
          : r.radius[p] + r.radius[i];
      assert.ok(Math.abs(d - want) < 1e-13, `circle ${i} and generator ${p}`);
    }
  for (const [field, request] of [
    ["depth", { ...q, depth: 13 }],
    ["minRadius", { ...q, minRadius: 0 }],
    ["maxCircles", { ...q, maxCircles: 5001 }],
    ["seed", { ...q, seed: "x" }],
    [
      "window.xMax",
      { ...q, window: { xMin: 0.4, xMax: 0.3, yMin: 0.4, yMax: 0.6 } },
    ],
  ])
    assert.equal(
      JSON.parse(globalThis.tangentGardenGarden(JSON.stringify(request))).field,
      field,
    );
  // A view window and a kept circle cross the bridge: fewer circles, the
  // gaps outside the view counted, and the kept circle with its generators.
  const view = lifted(
    globalThis.tangentGardenGarden(
      JSON.stringify({
        ...q,
        minRadius: 0.0002,
        window: { xMin: 0.28, xMax: 0.42, yMin: 0.47, yMax: 0.58 },
        keep: { curvature: 15, x: 0, y: 4 },
      }),
    ),
  );
  assert.ok(view.omitted.view > 0 && view.curvature.length < 5000);
  const kept = view.curvature.findIndex(
    (b, i) => b === 15 && view.weightedX[i] === 0 && view.weightedY[i] === 4,
  );
  assert.ok(kept > 0, "the kept circle crosses the bridge");
  assert.deepEqual(view.parents[kept], [1, 2, 3]);
  console.log(
    `Garden: typed circle packing bridge passed (${r.curvature.length} circles, ${replyBytes(raw)} bytes; windowed ${view.curvature.length})`,
  );
}
// Hyperbolic lace uses the same lifted transport.
{
  // The largest admitted patch (engine.LaceMaxTiles).
  const q = { tiling: "7,3", depth: 8, maxTiles: 2000, starPoint: 0.3 };
  const raw = globalThis.tangentGardenLace(JSON.stringify(q));
  assert.equal(typeof raw, "object", "lace geometry must use typed transport");
  const r = lifted(raw);
  const n = r.center.length;
  assert.equal(n, 2000);
  assert.equal(r.stopped, "count");
  for (const k of ["depth", "parent", "via", "reversed", "transform"])
    assert.equal(r[k].length, n, k);
  assert.equal(r.corners.length, 7 * n);
  assert.equal(r.arcStart.length, 14 * n);
  assert.equal(r.edgeCenter.length, r.edgeA.length);
  assert.deepEqual(r.center[0], { x: 0, y: 0 });
  assert.equal(r.reversed[1], true);
  // Every tile side survives the bridge as a geodesic: a diameter, or a
  // circle orthogonal to the rim through both its vertices.
  for (let e = 0; e < r.edgeA.length; e++) {
    const a = r.vertex[r.edgeA[e]],
      b = r.vertex[r.edgeB[e]];
    if (r.edgeStraight[e]) {
      assert.ok(Math.abs(a.x * b.y - a.y * b.x) < 1e-12, `edge ${e}`);
      continue;
    }
    const c = r.edgeCenter[e],
      rho = r.edgeRadius[e];
    assert.ok(
      Math.abs(c.x * c.x + c.y * c.y - 1 - rho * rho) < 1e-9 * (1 + rho * rho),
      `edge ${e}`,
    );
    for (const p of [a, b])
      assert.ok(
        Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - rho) < 1e-12,
        `edge ${e}`,
      );
  }
  for (const [field, request] of [
    ["depth", { ...q, depth: 9 }],
    ["depth", { ...q, tiling: "3,7", depth: 12 }],
    ["maxTiles", { ...q, maxTiles: 2001 }],
    ["starPoint", { ...q, starPoint: 2 }],
    ["tiling", { ...q, tiling: "8,3" }],
  ])
    assert.equal(
      JSON.parse(globalThis.tangentGardenLace(JSON.stringify(request))).field,
      field,
    );
  // {3,7}'s own depth bound: at depth 11 the default 1,000-tile limit
  // ends its patch, three corners and six strokes per triangle, and the
  // ceiling holds the whole depth, 1,162 triangles.
  const triangles = lifted(
    globalThis.tangentGardenLace(
      JSON.stringify({ ...q, tiling: "3,7", depth: 11, maxTiles: 1000 }),
    ),
  );
  assert.equal(triangles.tiling, "3,7");
  assert.equal(triangles.center.length, 1000);
  assert.equal(triangles.stopped, "count");
  assert.equal(triangles.corners.length, 3000);
  assert.equal(triangles.arcStart.length, 6000);
  const whole = lifted(
    globalThis.tangentGardenLace(
      JSON.stringify({ ...q, tiling: "3,7", depth: 11 }),
    ),
  );
  assert.equal(whole.center.length, 1162);
  assert.equal(whole.stopped, "");
  // A moved patch and the frames of a motion cross the same transport. The
  // frame at a motion's start is the static moved patch exactly, the frame
  // reply carries geometry alone, and its isometry is the path's.
  const isometry = { offset: 0.6, direction: 1, rotation: 0.5 };
  const motion = { offset: 0.2, orbits: 1, turns: -1 };
  const moved = lifted(
    globalThis.tangentGardenLace(JSON.stringify({ ...q, isometry })),
  );
  assert.deepEqual(moved.isometry, isometry);
  assert.deepEqual(moved.depth, r.depth, "moving keeps the tiles");
  assert.notDeepEqual(moved.vertex, r.vertex);
  assert.ok(moved.coverage.radius > 0 && moved.coverage.radius < 1);
  const frameOf = (progress, lace = { ...q, isometry }) =>
    globalThis.tangentGardenLaceFrame(
      JSON.stringify({ lace, motion, progress }),
    );
  const rawFrame = frameOf(0);
  assert.equal(typeof rawFrame, "object", "frames must use typed transport");
  const start = lifted(rawFrame);
  for (const k of [
    "center",
    "transform",
    "vertex",
    "edgeCenter",
    "edgeRadius",
    "edgeStraight",
    "arcStart",
    "arcEnd",
    "arcCenter",
    "arcRadius",
    "arcStraight",
    "coverage",
  ])
    assert.deepEqual(start[k], moved[k], `frame 0's ${k}`);
  for (const k of ["depth", "parent", "corners", "edgeA"])
    assert.equal(start[k], undefined, `a frame leaves out ${k}`);
  assert.deepEqual(lifted(frameOf(1)).vertex, moved.vertex);
  const half = lifted(frameOf(0.5));
  assert.equal(half.isometry.offset, motion.offset);
  // Half an orbit, reported within half a turn of the start.
  assert.ok(Math.abs(half.isometry.direction - (1 - Math.PI)) < 1e-12);
  // Another patch's frame replaces the frozen one.
  const small = lifted(frameOf(0.5, { ...q, depth: 2, isometry }));
  assert.equal(small.center.length, 29);
  for (const [field, request] of [
    ["isometry.offset", { ...q, isometry: { ...isometry, offset: 0.81 } }],
    ["isometry.rotation", { ...q, isometry: { ...isometry, rotation: 101 } }],
  ])
    assert.equal(
      JSON.parse(globalThis.tangentGardenLace(JSON.stringify(request))).field,
      field,
    );
  for (const [field, request] of [
    ["motion.turns", { lace: q, motion: { ...motion, turns: 4 }, progress: 0 }],
    [
      "motion.offset",
      { lace: q, motion: { ...motion, offset: 1 }, progress: 0 },
    ],
    ["progress", { lace: q, motion, progress: 2 }],
  ])
    assert.equal(
      JSON.parse(globalThis.tangentGardenLaceFrame(JSON.stringify(request)))
        .field,
      field,
    );
  // Detail for a view: a window at the rim at 30× gives tiles far beyond
  // the depth bound through the same transport, and its frames move that
  // patch. A frame for another window replaces the frozen one.
  const at = (x, y, zoom) => {
    const k = 350 * zoom;
    return {
      window: {
        xMin: x - 500 / k,
        xMax: x + 500 / k,
        yMin: y - 380 / k,
        yMax: y + 380 / k,
      },
      minRadius: 3 / k,
    };
  };
  const deep = { ...q, depth: 5, ...at(0.6, 0.79, 30) };
  const rawView = globalThis.tangentGardenLace(JSON.stringify(deep));
  assert.equal(typeof rawView, "object", "a view must use typed transport");
  const view = lifted(rawView);
  assert.equal(view.stopped, "");
  assert.ok(Math.max(...view.depth) > 8, "a view reaches past the depth");
  assert.equal(view.corners.length, 7 * view.center.length);
  assert.ok(view.omitted.view > 0 && view.omitted.radius > 0);
  const viewFrame = (progress, lace) =>
    lifted(
      globalThis.tangentGardenLaceFrame(
        JSON.stringify({ lace, motion, progress }),
      ),
    );
  assert.deepEqual(viewFrame(0, deep).vertex, view.vertex);
  const other = { ...q, depth: 5, ...at(-0.6, 0.79, 30) };
  const otherView = lifted(globalThis.tangentGardenLace(JSON.stringify(other)));
  assert.equal(
    viewFrame(0.5, other).center.length,
    otherView.center.length,
    "another window's frame replaces the frozen patch",
  );
  for (const [field, request] of [
    ["window.xMax", { ...deep, window: { ...deep.window, xMax: -2 } }],
    ["minRadius", { ...deep, minRadius: 0 }],
    ["minRadius", { ...q, minRadius: 0.01 }],
  ])
    assert.equal(
      JSON.parse(globalThis.tangentGardenLace(JSON.stringify(request))).field,
      field,
    );
  console.log(
    `Lace: typed hyperbolic tiling bridge passed (${n} tiles, ${replyBytes(raw)} bytes; frame ${replyBytes(rawFrame)} bytes; view ${view.center.length} tiles, ${replyBytes(rawView)} bytes)`,
  );
}
const config = {
  kind: "evolute",
  curve: {
    format: "parametric",
    x: "2*cos(t)",
    y: "3*sin(t)",
    min: 0,
    max: Math.PI * 2,
  },
  samples: 1000,
  lines: 30,
};
const result = planar(globalThis.tangentGardenCompute(JSON.stringify(config)));
assert.equal(result.base.length, 1000);
assert.ok(Math.abs(result.derived[0].x + 2.5) < 1e-5);
assert.equal(result.rays.length, 30);
// A contour study's points leave the JSON as floats.
{
  const { config: engraving } = presets.find(
    (p) => p.title === "An engraving of standing waves",
  );
  const raw = globalThis.tangentGardenCompute(JSON.stringify(engraving));
  assert.equal(typeof raw, "object");
  assert.ok(replyBytes(raw) < 1.5 * raw.lifted.floats.byteLength);
  const r = lifted(raw);
  assert.equal(r.contours.family.length, 6);
  assert.ok(r.contours.curve.contours[0].points[0].x > 0);
}
assert.ok(planar(globalThis.tangentGardenCompute("{")).error);
// A validation error names the field it is about, for the notebook to show
// beside that control; an error about the whole study names none.
const planarRefused = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({ ...config, curve: { ...config.curve, max: -1 } }),
  ),
);
assert.match(planarRefused.error, /greater than domain end/);
assert.equal(planarRefused.field, "curve.max");
assert.equal("field" in planar(globalThis.tangentGardenCompute("{")), false);
// The probe between samples: the ellipse (2 cos t, 3 sin t) at t = 0.3,
// off its samples, with curvature 6/(4 sin² t + 9 cos² t)^{3/2}; the probe
// alone is the full study's probe, and a malformed one is refused.
const probeT = 0.3;
const probeOnly = JSON.parse(
  globalThis.tangentGardenProbe(
    JSON.stringify({ ...config, probe: { t: probeT } }),
  ),
);
const probeFull = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({ ...config, probe: { t: probeT } }),
  ),
).probe;
assert.deepEqual(probeOnly, { probe: probeFull });
assert.equal(probeFull.t, probeT);
assert.ok(
  Math.abs(
    probeFull.curvature -
      6 / (4 * Math.sin(probeT) ** 2 + 9 * Math.cos(probeT) ** 2) ** 1.5,
  ) < 1e-7,
);
assert.match(
  JSON.parse(
    globalThis.tangentGardenProbe(
      JSON.stringify({ ...config, probe: { t: 99 } }),
    ),
  ).error,
  /probe/,
);
assert.ok(
  JSON.parse(globalThis.tangentGardenProbe(JSON.stringify(config))).error,
);
// Refining between samples in the plane: the line (t, 0.02) inverts in the
// unit circle to the circle through the origin with center (0, 25). The
// refined image stays on it, joined, and reaches its far point (0, 50).
const planarNearMiss = (adaptive) =>
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        kind: "inversion",
        curve: { format: "parametric", x: "t", y: "0.02", min: -3, max: 3 },
        inversion: { center: { x: 0, y: 0 }, radius: 1 },
        samples: 64,
        lines: 8,
        adaptive,
      }),
    ),
  );
assert.equal(planarNearMiss(false).adaptive, undefined);
const planarImage = planarNearMiss(true).adaptive.derived;
assert.ok(planarImage.inserted > 0 && !planarImage.exhausted);
assert.equal(planarImage.points.length, planarImage.at.length);
assert.ok(planarImage.points.every((p) => p !== null));
assert.ok(
  planarImage.points.every(
    (p) => Math.abs(Math.hypot(p.x, p.y - 25) - 25) < 1e-7,
  ),
);
assert.ok(Math.max(...planarImage.points.map((p) => p.y)) > 49.99);
// Refined to a view, the image's pieces in view meet a tolerance of the
// view's own size, reported as view, and stay on the circle; a view as
// large as the study, or one that is not a rectangle, is refused or
// changes nothing.
const planarView = (view) =>
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        kind: "inversion",
        curve: { format: "parametric", x: "t", y: "0.02", min: -3, max: 3 },
        inversion: { center: { x: 0, y: 0 }, radius: 1 },
        samples: 64,
        lines: 8,
        adaptive: true,
        view,
      }),
    ),
  );
const focusedImage = planarView({ x0: 0.9, y0: -0.08, x1: 1.1, y1: 0.12 })
  .adaptive.derived;
assert.ok(focusedImage.view > 0 && focusedImage.view < planarImage.tolerance);
assert.ok(focusedImage.inserted > planarImage.inserted);
assert.equal(focusedImage.unresolved, 0);
assert.ok(
  focusedImage.points.every(
    (p) => p && Math.abs(Math.hypot(p.x, p.y - 25) - 25) < 1e-7,
  ),
);
assert.deepEqual(
  planarView({ x0: -100, y0: -100, x1: 100, y1: 100 }).adaptive,
  planarNearMiss(true).adaptive,
);
assert.match(planarView({ x0: 1, y0: 0, x1: 0, y1: 1 }).error, /view/);
// Each member of an offset stack is refined on its own: the unit circle's
// offsets toward its center by 0.2 and 0.5 are circles of radius 0.8 and 0.5.
const planarStack = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "offset",
      curve: { ...config.curve, x: "cos(t)", y: "sin(t)" },
      stack: { enabled: true, from: 0.2, to: 0.5, count: 2 },
      samples: 64,
      adaptive: true,
    }),
  ),
).adaptive.family;
assert.equal(planarStack.length, 2);
for (const [k, radius] of [0.8, 0.5].entries()) {
  const member = planarStack[k];
  assert.ok(member.inserted > 0 && member.breaks === 0);
  assert.equal(member.points.length, member.at.length);
  assert.ok(
    member.points.every((p) => Math.abs(Math.hypot(p.x, p.y) - radius) < 1e-7),
  );
}
// A refined caustic carries whether each point is virtual: the nephroid,
// parallel light reflected in the unit circle, is virtual on the half
// x < 0 of the circle, its points with x < 0 on that half.
const planarNephroid = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "catacaustic",
      curve: { ...config.curve, x: "cos(t)", y: "sin(t)" },
      source: { kind: "parallel", position: { x: 0, y: 0 }, angle: 0 },
      samples: 64,
      adaptive: true,
    }),
  ),
).adaptive.derived;
assert.ok(planarNephroid.inserted > 0 && planarNephroid.breaks === 0);
assert.equal(planarNephroid.virtual.length, planarNephroid.points.length);
assert.ok(planarNephroid.virtual.some(Boolean));
assert.ok(
  planarNephroid.points.every(
    (p, k) => Math.abs(p.x) < 1e-3 || p.x < 0 === planarNephroid.virtual[k],
  ),
);
// A refined involute of the unit circle, unwound from t = 0 with string
// offset ½, lies on (cos t + (t + ½) sin t, sin t − (t + ½) cos t), whose
// distance from the center is √(1 + (t + ½)²).
const planarInvolute = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "involute",
      curve: {
        ...config.curve,
        x: "cos(t)",
        y: "sin(t)",
        min: 0,
        max: 4 * Math.PI,
      },
      offset: 0.5,
      samples: 64,
      adaptive: true,
    }),
  ),
).adaptive.derived;
assert.ok(planarInvolute.inserted > 0 && planarInvolute.breaks === 0);
assert.ok(
  planarInvolute.points.every((p, k) => {
    const t = (planarInvolute.at[k] * 4 * Math.PI) / 63;
    return Math.abs(Math.hypot(p.x, p.y) - Math.hypot(1, t + 0.5)) < 1e-9;
  }),
);
console.log("Planar refinement WASM bridge passed.");
// The probe's diagnostics: a circle of radius 2 turning left has κ = ½ and
// its center at the origin at every sample, and a quarter turn's length π.
const planarProbe = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      curve: { ...config.curve, x: "2*cos(t)", y: "2*sin(t)", max: Math.PI },
      samples: 65,
      diagnostics: true,
    }),
  ),
).diagnostics;
assert.equal(planarProbe.curvature.length, 65);
assert.ok(planarProbe.curvature.every((k) => Math.abs(k - 0.5) < 1e-8));
assert.ok(planarProbe.center.every((c) => Math.hypot(c.x, c.y) < 1e-7));
assert.ok(Math.abs(planarProbe.length[32] - Math.PI) < 1e-9);
assert.equal(result.diagnostics, undefined);
console.log("Planar probe WASM bridge passed.");
const scalars = JSON.parse(
  globalThis.tangentGardenScalars(JSON.stringify(["2*pi", "phi", "ln(e)"])),
);
assert.deepEqual(scalars.values, [2 * Math.PI, (1 + Math.sqrt(5)) / 2, 1]);
assert.ok(JSON.parse(globalThis.tangentGardenScalars('["t"]')).error);
assert.ok(JSON.parse(globalThis.tangentGardenScalars('["1/0"]')).error);
assert.equal(result.rays.at(-1).sampleIndex, 999);
const pedal = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "pedal",
      curve: { ...config.curve, x: "cos(t)", y: "sin(t)" },
      pole: { x: 1, y: 0 },
    }),
  ),
);
assert.equal(pedal.invalid, 0);
assert.equal(pedal.rays.length, config.lines);
for (const i of [0, 249, 500, 999]) {
  const t = (i * 2 * Math.PI) / 999;
  assert.ok(
    Math.abs(pedal.derived[i].x - (1 + Math.cos(t) - Math.cos(t) ** 2)) < 1e-7,
  );
  assert.ok(
    Math.abs(pedal.derived[i].y - Math.sin(t) * (1 - Math.cos(t))) < 1e-7,
  );
  assert.equal(pedal.virtual[i], false);
}
// Contrapedal and orthotomic of the unit circle about the pole (1, 0).
const family = Object.fromEntries(
  ["contrapedal", "orthotomic"].map((kind) => [
    kind,
    planar(
      globalThis.tangentGardenCompute(
        JSON.stringify({
          ...config,
          kind,
          curve: { ...config.curve, x: "cos(t)", y: "sin(t)" },
          pole: { x: 1, y: 0 },
        }),
      ),
    ),
  ]),
);
for (const i of [0, 249, 500, 999]) {
  const t = (i * 2 * Math.PI) / 999;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const k = family.contrapedal.derived[i];
  const q = family.orthotomic.derived[i];
  assert.ok(Math.abs(k.x - c * c) < 1e-7 && Math.abs(k.y - c * s) < 1e-7);
  assert.ok(Math.abs(q.x - (1 + 2 * c - 2 * c * c)) < 1e-7);
  assert.ok(Math.abs(q.y - 2 * s * (1 - c)) < 1e-7);
}
assert.equal(family.contrapedal.invalid, 0);
assert.equal(family.orthotomic.rays.length, config.lines);
assert.ok(
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({ ...config, kind: "orthotomic", pole: { x: "a", y: 0 } }),
    ),
  ).error,
);
// Offsets of the counterclockwise circle of radius 2: positive d moves inward,
// d = 2 collapses to the center, and a missing distance means zero.
for (const [distance, radius] of [
  [0.5, 1.5],
  [-1, 3],
  [2, 0],
  [undefined, 2],
]) {
  const offset = planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        kind: "offset",
        curve: { ...config.curve, x: "2*cos(t)", y: "2*sin(t)" },
        distance,
      }),
    ),
  );
  assert.equal(offset.invalid, 0);
  assert.equal(offset.rays.length, config.lines);
  for (const i of [0, 249, 500, 999]) {
    const t = (i * 2 * Math.PI) / 999;
    assert.ok(Math.abs(offset.derived[i].x - radius * Math.cos(t)) < 1e-7);
    assert.ok(Math.abs(offset.derived[i].y - radius * Math.sin(t)) < 1e-7);
  }
}
assert.ok(
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({ ...config, kind: "offset", distance: "1" }),
    ),
  ).error,
);
// A stack of offsets of a radius-2 circle is three concentric circles, with
// generating circles of the largest distance centered on the curve.
const stack = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "offset",
      curve: { ...config.curve, x: "2*cos(t)", y: "2*sin(t)" },
      stack: { enabled: true, from: -1, to: 0.5, count: 3 },
      circles: true,
    }),
  ),
);
assert.equal(stack.invalid, 0);
assert.equal(stack.derived.length, 0);
assert.deepEqual(
  stack.family.map((path) => path.distance),
  [-1, -0.25, 0.5],
);
for (const [k, radius] of [3, 2.25, 1.5].entries())
  for (const i of [0, 249, 500, 999]) {
    const t = (i * 2 * Math.PI) / 999;
    const p = stack.family[k].points[i];
    assert.ok(Math.abs(p.x - radius * Math.cos(t)) < 1e-7);
    assert.ok(Math.abs(p.y - radius * Math.sin(t)) < 1e-7);
  }
assert.equal(stack.circles.length, config.lines);
for (const [i, circle] of stack.circles.entries()) {
  assert.equal(circle.radius, 1);
  assert.equal(circle.sampleIndex, stack.rays[i].sampleIndex);
  assert.ok(Math.abs(Math.hypot(circle.center.x, circle.center.y) - 2) < 1e-9);
}
assert.match(
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        kind: "offset",
        stack: { enabled: true, from: -1, to: 1, count: 65 },
      }),
    ),
  ).error,
  /2–64/,
);
// A rim point of a circle rolling inside one four times its size traces an
// astroid, which closes after one turn with four cusps.
const roulette = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "offset",
      distance: 0.1,
      curve: {
        ...config.curve,
        format: "roulette",
        roulette: {
          roll: "inside",
          fixedRadius: 4,
          radius: 1,
          arm: 1,
          phase: 0,
        },
      },
    }),
  ),
);
assert.equal(roulette.roulette.turns, 1);
assert.equal(roulette.roulette.lobes, 4);
assert.equal(roulette.roulette.fixedRadius, 4);
assert.equal(roulette.roulette.positions.length, config.lines);
for (const p of roulette.base.filter(Boolean))
  assert.ok(
    Math.abs(Math.cbrt(p.x * p.x) + Math.cbrt(p.y * p.y) - Math.cbrt(16)) <
      1e-9,
  );
for (const s of roulette.roulette.positions) {
  assert.ok(Math.abs(Math.hypot(s.contact.x, s.contact.y) - 4) < 1e-12);
  assert.ok(Math.abs(Math.hypot(s.center.x, s.center.y) - 3) < 1e-12);
  assert.deepEqual(s.point, roulette.base[s.sampleIndex]);
}
assert.equal(
  planar(globalThis.tangentGardenCompute(JSON.stringify(config))).roulette,
  undefined,
);
assert.match(
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        curve: {
          ...config.curve,
          format: "roulette",
          roulette: { roll: "inside", fixedRadius: 1, radius: 1, arm: 1 },
        },
      }),
    ),
  ).error,
  /smaller than the fixed radius/,
);
// A circle of radius 1 rolling outside a circle of radius 3 traces the
// three-cusped epicycloid (4cos t − cos 4t, 4sin t − sin 4t).
const rolling = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "rolling",
      curve: { ...config.curve, x: "3*cos(t)", y: "3*sin(t)" },
      rolling: { side: "right", radius: 1, arm: 1, phase: 0 },
    }),
  ),
);
assert.equal(rolling.invalid, 0);
rolling.derived.forEach((p, j) => {
  const t = (j * 2 * Math.PI) / (config.samples - 1);
  assert.ok(
    Math.hypot(
      p.x - (4 * Math.cos(t) - Math.cos(4 * t)),
      p.y - (4 * Math.sin(t) - Math.sin(4 * t)),
    ) < 1e-9,
  );
});
// Refined between 64 samples, the epicycloid stays on its closed form.
const refinedRolling = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "rolling",
      curve: { ...config.curve, x: "3*cos(t)", y: "3*sin(t)" },
      rolling: { side: "right", radius: 1, arm: 1, phase: 0 },
      samples: 64,
      adaptive: true,
    }),
  ),
).adaptive.derived;
assert.ok(refinedRolling.inserted > 0 && refinedRolling.breaks === 0);
assert.ok(
  refinedRolling.points.every((p, k) => {
    const t = (refinedRolling.at[k] * 2 * Math.PI) / 63;
    return (
      Math.hypot(
        p.x - (4 * Math.cos(t) - Math.cos(4 * t)),
        p.y - (4 * Math.sin(t) - Math.sin(4 * t)),
      ) < 1e-9
    );
  }),
);
// Refined between 64 samples, a sliding ladder's chords envelope the
// astroid (cos³ t, sin³ t) through its cusps, and circles of radius 0.9 on
// an ellipse envelope its offsets ±0.9, a refined path for each branch.
const ladder = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "envelope",
      curve: { ...config.curve, x: "cos(t)", y: "0" },
      envelope: { mode: "chord", x: "0", y: "sin(t)" },
      samples: 64,
      adaptive: true,
    }),
  ),
).adaptive.derived;
assert.ok(ladder.inserted > 0 && ladder.breaks === 0);
assert.equal(ladder.virtual.length, ladder.points.length);
assert.ok(
  ladder.points.every((p, k) => {
    const t = (ladder.at[k] * 2 * Math.PI) / 63;
    return (
      !ladder.virtual[k] &&
      Math.hypot(p.x - Math.cos(t) ** 3, p.y - Math.sin(t) ** 3) < 1e-7
    );
  }),
);
const ringed = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "envelope",
      curve: { ...config.curve, x: "2*cos(t)", y: "sin(t)" },
      envelope: { mode: "circle", radius: "0.9" },
      samples: 64,
      adaptive: true,
    }),
  ),
).adaptive;
assert.equal(ringed.derived, undefined);
assert.equal(ringed.family.length, 2);
ringed.family.forEach((branch, side) => {
  assert.ok(branch.inserted > 0 && branch.breaks === 0);
  assert.ok(
    branch.points.every((p, k) => {
      const t = (branch.at[k] * 2 * Math.PI) / 63;
      const n = Math.hypot(Math.cos(t), 2 * Math.sin(t));
      const d = side === 0 ? 0.9 : -0.9;
      return (
        Math.hypot(
          p.x - (2 * Math.cos(t) - (d * Math.cos(t)) / n),
          p.y - (Math.sin(t) - (2 * d * Math.sin(t)) / n),
        ) < 1e-7
      );
    }),
  );
});
assert.equal(rolling.rolling.length, config.lines);
rolling.rolling.forEach((s, k) => {
  assert.deepEqual(s.contact, rolling.base[s.sampleIndex]);
  assert.deepEqual(s.point, rolling.derived[s.sampleIndex]);
  assert.deepEqual(rolling.rays[k].origin, s.contact);
  assert.ok(Math.abs(Math.hypot(s.center.x, s.center.y) - 4) < 1e-9);
});
assert.deepEqual(result.rolling, []);
assert.match(
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        kind: "rolling",
        rolling: { side: "up", radius: 1, arm: 1, phase: 0 },
      }),
    ),
  ).error,
  /left or right/,
);
// An ellipse rolling outside a congruent ellipse from matching vertices: its
// focus stays 2a = 4 from the fixed ellipse's far focus (−1.6, 0).
const moving = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "rolling",
      curve: { ...config.curve, x: "2*cos(t)", y: "1.2*sin(t)" },
      rolling: {
        side: "right",
        shape: "curve",
        radius: 1,
        arm: 1,
        phase: 0,
        curve: {
          x: "2*cos(t)",
          y: "1.2*sin(t)",
          min: 0,
          max: 2 * Math.PI,
          start: 0,
        },
        point: { x: 1.6, y: 0 },
      },
    }),
  ),
);
assert.equal(moving.invalid, 0);
assert.equal(moving.moving.closed, true);
assert.equal(moving.moving.path.length, config.samples);
assert.equal(moving.moving.positions.length, config.lines);
assert.deepEqual(moving.rolling, []);
moving.derived.forEach((p) =>
  assert.ok(Math.abs(Math.hypot(p.x + 1.6, p.y) - 4) < 1e-8),
);
moving.moving.positions.forEach((s) => {
  assert.deepEqual(s.contact, moving.base[s.sampleIndex]);
  assert.deepEqual(s.point, moving.derived[s.sampleIndex]);
});
assert.equal(result.moving, undefined);
assert.match(
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        kind: "rolling",
        rolling: {
          side: "left",
          shape: "curve",
          curve: { x: "cos(t)", y: "sin(t)", min: 0, max: 1, start: 2 },
          point: { x: 0, y: 0 },
        },
      }),
    ),
  ).error,
  /outside its domain/,
);
// Chords from t to 2t on the unit circle envelope the cardioid
// (2e^{it} + e^{2it})/3, touching each chord a third of the way along.
const chords = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "envelope",
      curve: { ...config.curve, x: "cos(t)", y: "sin(t)", a: 2 },
      envelope: {
        mode: "chord",
        angle: "",
        x: "cos(a*t)",
        y: "sin(a*t)",
        extend: false,
      },
    }),
  ),
);
assert.equal(chords.second.length, config.samples);
assert.equal(chords.derived[0], null);
assert.equal(chords.derived.at(-1), null);
assert.ok(chords.warnings.some((w) => /endpoints coincide/.test(w)));
for (const i of [1, 250, 500, 998]) {
  const t = (i * 2 * Math.PI) / 999;
  const want = {
    x: (2 * Math.cos(t) + Math.cos(2 * t)) / 3,
    y: (2 * Math.sin(t) + Math.sin(2 * t)) / 3,
  };
  assert.ok(
    Math.hypot(chords.derived[i].x - want.x, chords.derived[i].y - want.y) <
      1e-7,
  );
  assert.equal(chords.virtual[i], false);
}
assert.equal(chords.rays.length, config.lines - 2);
chords.rays.forEach((ray) => {
  assert.deepEqual(ray.end, chords.second[ray.sampleIndex]);
  assert.deepEqual(ray.origin, chords.base[ray.sampleIndex]);
});
assert.equal(result.second, undefined);
assert.match(
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        kind: "envelope",
        envelope: { mode: "angle", angle: "s", x: "", y: "", extend: false },
      }),
    ),
  ).error,
  /direction angle/,
);
// Circles centered on the parabola 4y = x² through its focus: the right
// branch is the directrix y = −1, the left collapses to the focus.
const rings = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "envelope",
      curve: { ...config.curve, x: "t", y: "t^2/4", min: -3, max: 3 },
      envelope: {
        mode: "circle",
        angle: "",
        x: "",
        y: "",
        extend: false,
        radius: "t^2/4+1",
      },
    }),
  ),
);
assert.deepEqual(
  rings.family.map((path) => path.branch),
  ["left", "right"],
);
assert.equal(rings.derived.length, 0);
assert.equal(rings.circles.length, config.lines);
for (const i of [0, 250, 700, 999]) {
  const t = -3 + (i * 6) / 999;
  const [focus, directrix] = rings.family.map((path) => path.points[i]);
  assert.ok(Math.hypot(focus.x, focus.y - 1) < 1e-8);
  assert.ok(Math.hypot(directrix.x - t, directrix.y + 1) < 1e-8);
}
rings.circles.forEach((c) => {
  const t = c.center.x;
  assert.ok(Math.abs(c.radius - (t * t) / 4 - 1) < 1e-12);
});
assert.match(
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        kind: "envelope",
        envelope: { mode: "circle", radius: "s" },
      }),
    ),
  ).error,
  /circle radius/,
);
// A circle through the center of inversion maps to a line, open where the
// circle passes through the center; the pedal of an ellipse about its center
// inverts into the reciprocal ellipse a²x² + b²y² = 1.
const inversion = { center: { x: 0, y: 0 }, radius: 2 };
const inverted = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "inversion",
      curve: { ...config.curve, x: "1+cos(t)", y: "sin(t)" },
      inversion,
    }),
  ),
);
assert.equal(inverted.inversion.radius, 2);
assert.equal(inverted.input, undefined);
assert.equal(inverted.inversion.breaks.length, 1);
assert.ok(Math.abs(inverted.inversion.breaks[0] - 500) <= 1);
inverted.derived.forEach(
  (p) => p && assert.ok(Math.abs(p.x - 2) < 1e-9 * Math.max(1, Math.abs(p.y))),
);
inverted.rays.forEach((ray) => {
  assert.deepEqual(ray.origin, inverted.base[ray.sampleIndex]);
  assert.deepEqual(ray.target, inverted.derived[ray.sampleIndex]);
});
const reciprocal = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "inversion",
      curve: { ...config.curve, x: "2*cos(t)", y: "1.1*sin(t)" },
      pole: { x: 0, y: 0 },
      input: "pedal",
      inversion: { ...inversion, radius: 1 },
    }),
  ),
);
assert.equal(reciprocal.input.length, config.samples);
reciprocal.derived.forEach((p) =>
  assert.ok(Math.abs(4 * p.x * p.x + 1.21 * p.y * p.y - 1) < 1e-9),
);
assert.match(
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        kind: "inversion",
        inversion: { ...inversion, radius: 0 },
      }),
    ),
  ).error,
  /inversion radius/,
);
// Any construction acts on a derived input: unwinding a string from an
// ellipse's evolute, starting with the radius of curvature at the domain
// start, retraces the ellipse. An evolute cannot feed a second-order
// construction.
const involute = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      kind: "involute",
      input: "evolute",
      offset: Math.pow(4 * Math.sin(0.1) ** 2 + Math.cos(0.1) ** 2, 1.5) / 2,
      curve: {
        ...config.curve,
        x: "2*cos(t)",
        y: "sin(t)",
        min: 0.1,
        max: 1.4,
      },
    }),
  ),
);
assert.equal(involute.invalid, 0);
assert.equal(involute.input.length, config.samples);
involute.derived.forEach((p, j) => {
  const t = 0.1 + (1.3 * j) / (config.samples - 1);
  assert.ok(Math.hypot(p.x - 2 * Math.cos(t), p.y - Math.sin(t)) < 1e-6);
});
assert.match(
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({ ...config, kind: "evolute", input: "evolute" }),
    ),
  ).error,
  /fourth derivative/,
);
// The deltoid 2e^{it} + e^{-2it} closes after 2π, with its epicycles chained
// from the origin; a Lissajous 3:2 figure projects from its two guides.
const deltoid = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      curve: {
        ...config.curve,
        format: "fourier",
        terms: [
          { frequency: 1, radius: 2, phase: 0 },
          { frequency: -2, radius: 1, phase: 0 },
        ],
      },
    }),
  ),
);
assert.equal(deltoid.harmonic.period, 2 * Math.PI);
assert.equal(deltoid.harmonic.whole, true);
assert.deepEqual(deltoid.harmonic.radii, [2, 1]);
assert.equal(deltoid.harmonic.positions.length, config.lines);
for (const s of deltoid.harmonic.positions) {
  assert.deepEqual(s.joints[0], { x: 0, y: 0 });
  assert.ok(Math.abs(Math.hypot(s.joints[1].x, s.joints[1].y) - 2) < 1e-12);
  assert.deepEqual(s.point, deltoid.base[s.sampleIndex]);
}
const lissajous = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      curve: {
        ...config.curve,
        format: "lissajous",
        lissajous: {
          amplitudeX: 1,
          amplitudeY: 1,
          frequencyX: 1.5,
          frequencyY: 1,
          phase: 0,
        },
      },
    }),
  ),
);
assert.ok(Math.abs(lissajous.harmonic.period - 4 * Math.PI) < 1e-12);
assert.equal(lissajous.harmonic.whole, false);
assert.equal(lissajous.harmonic.guides.length, 2);
for (const s of lissajous.harmonic.positions) {
  assert.ok(Math.abs(s.joints[0].x - s.point.x) < 1e-12);
  assert.ok(Math.abs(s.joints[1].y - s.point.y) < 1e-12);
}
assert.match(
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        curve: { ...config.curve, format: "fourier", terms: [] },
      }),
    ),
  ).error,
  /1–16 terms/,
);
// Seven equal-speed pursuers on the unit heptagon spiral in on logarithmic
// spirals, r = 1 − t sin(π/7), and stop when neighbors are ε apart.
const heptagon = Array.from({ length: 7 }, (_, j) => ({
  x: Math.cos((2 * Math.PI * j) / 7),
  y: Math.sin((2 * Math.PI * j) / 7),
  speed: 1,
}));
const chase = planar(
  globalThis.tangentGardenCompute(
    JSON.stringify({
      ...config,
      curve: {
        ...config.curve,
        format: "pursuit",
        min: 0,
        max: 2.4,
        pursuit: { pursuers: heptagon, capture: 0.001 },
      },
    }),
  ),
);
const sin7 = Math.sin(Math.PI / 7);
assert.ok(
  Math.abs(chase.pursuit.capture.time - (1 - 0.001 / (2 * sin7)) / sin7) < 1e-9,
);
assert.equal(chase.pursuit.paths.length, 7);
for (const polygon of chase.pursuit.polygons) {
  const t = (2.4 * polygon.sampleIndex) / (config.samples - 1);
  for (const p of polygon.points) {
    assert.ok(Math.abs(Math.hypot(p.x, p.y) - (1 - t * sin7)) < 1e-9);
  }
  assert.deepEqual(
    polygon.points[0],
    chase.pursuit.paths[0][polygon.sampleIndex],
  );
}
assert.equal(chase.pursuit.paths[3].at(-1), null);
assert.match(
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        curve: {
          ...config.curve,
          format: "pursuit",
          pursuit: { pursuers: heptagon.slice(0, 1), capture: 0.001 },
        },
      }),
    ),
  ).error,
  /2–16 pursuers/,
);
// Trajectories of a rotation, ẋ = −ay, ẏ = ax with a = 1, are circles; a
// seed outside the escape circle has none, and one field of expressions in
// x, y, and t carries the error.
const field = (f) =>
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        curve: {
          ...config.curve,
          format: "field",
          min: 0,
          max: 2 * Math.PI,
          a: 1,
          field: {
            x: "-a*y",
            y: "a*x",
            seeds: [
              { x: 1, y: 0 },
              { x: 0, y: 3 },
            ],
            escape: 2,
            ...f,
          },
        },
      }),
    ),
  );
const rotation = field({});
assert.equal(rotation.field.paths.length, 2);
for (const [j, p] of rotation.field.paths[0].entries()) {
  const t = (2 * Math.PI * j) / (config.samples - 1);
  assert.ok(Math.hypot(p.x - Math.cos(t), p.y - Math.sin(t)) < 1e-8);
  assert.deepEqual(p, rotation.base[j]);
}
assert.ok(rotation.field.paths[1].every((p) => p === null));
assert.deepEqual(rotation.field.ends, [
  { time: 2 * Math.PI, reason: "end" },
  { time: 0, reason: "escape" },
]);
for (const arrow of rotation.field.arrows)
  assert.ok(
    Math.hypot(
      arrow.velocity.x + arrow.point.y,
      arrow.velocity.y - arrow.point.x,
    ) < 1e-15,
  );
assert.equal(rotation.field.arrows.length, config.lines);
// Without t there is one direction field; with it there is none.
assert.equal(rotation.field.timed, false);
assert.ok(rotation.field.grid.points.length > 100);
for (const { point, velocity } of rotation.field.grid.points)
  assert.ok(Math.hypot(velocity.x + point.y, velocity.y - point.x) < 1e-15);
const timed = field({ x: "-a*y*cos(t)" });
assert.equal(timed.field.timed, true);
assert.equal(timed.field.grid.points.length, 0);
assert.match(field({ y: "x*z" }).error, /dy\/dt: unknown name "z"/);
// Cassini ovals ((x − a)² + y²)((x + a)² + y²) = b⁴ with a = 1 split into
// two at b < a and join into one at b > a; a family of levels comes back
// beside them, and the gradient at representative points.
const cassini = (implicit) =>
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        curve: {
          ...config.curve,
          format: "implicit",
          a: 1,
          implicit: {
            f: "((x-a)^2+y^2)*((x+a)^2+y^2)",
            level: 0.9 ** 4,
            family: { enabled: false, from: 0, to: 0, count: 0 },
            window: { xMin: -2, xMax: 2, yMin: -1.5, yMax: 1.5 },
            cells: 81,
            ...implicit,
          },
        },
      }),
    ),
  );
const ovals = (b) => {
  const r = cassini({ level: b ** 4 });
  assert.deepEqual(r.base, []);
  assert.deepEqual(r.derived, []);
  for (const { points } of r.contours.curve.contours)
    for (const { x, y } of points)
      assert.ok(
        Math.abs(((x - 1) ** 2 + y ** 2) * ((x + 1) ** 2 + y ** 2) - b ** 4) <
          1e-12,
      );
  return r.contours;
};
assert.equal(ovals(0.9).curve.contours.length, 2);
assert.equal(ovals(1.1).curve.contours.length, 1);
const nested = ovals(1.1);
assert.equal(nested.columns, 81);
assert.equal(nested.rows, 61);
assert.equal(nested.normals.length, config.lines);
for (const { point, gradient } of nested.normals) {
  const { x, y } = point;
  const exact = {
    x:
      2 * (x - 1) * ((x + 1) ** 2 + y ** 2) +
      2 * (x + 1) * ((x - 1) ** 2 + y ** 2),
    y: 2 * y * ((x + 1) ** 2 + y ** 2) + 2 * y * ((x - 1) ** 2 + y ** 2),
  };
  assert.ok(Math.hypot(gradient.x - exact.x, gradient.y - exact.y) < 1e-8);
}
const levels = cassini({
  family: { enabled: true, from: 0.5, to: 2.3, count: 4 },
}).contours.family;
assert.deepEqual(
  levels.map((l) => [l.level, l.contours.length]),
  [
    [0.5, 2],
    [1.1, 1],
    [1.7, 1],
    [2.3, 1],
  ],
);
// y/(x² + y² − a²) has a pole on the circle of radius a: it changes sign
// across it without reaching any level, and is located there.
const pole = cassini({ f: "y/(x^2+y^2-a^2)", level: 1 }).contours;
assert.ok(pole.discontinuities.length > 100);
for (const { x, y } of pole.discontinuities)
  assert.ok(Math.abs(Math.hypot(x, y) - 1) < 1e-12);
assert.match(cassini({ f: "x+t" }).error, /F\(x, y\) cannot use t/);
// The bridge carries whether F reads the shape parameter a; atan does not.
assert.equal(pole.usesA, true);
assert.equal(cassini({ f: "atan(y/x)-x^2" }).contours.usesA, false);
// The reference Clifford study, (a, b, c, d) = (−1.4, 1.6, 1, 0.7) from
// (0.1, 0.1): every accumulated iterate is counted in its fitted window,
// which stays within 1 + |c| by 1 + |d|, and the same request gives the same
// counts. Its first iterates follow the map; a Hénon orbit that leaves
// ±100000 stops there.
const iterated = (attractor) =>
  planar(
    globalThis.tangentGardenCompute(
      JSON.stringify({
        ...config,
        curve: {
          ...config.curve,
          format: "attractor",
          attractor: {
            map: "clifford",
            a: -1.4,
            b: 1.6,
            c: 1,
            d: 0.7,
            start: { x: 0.1, y: 0.1 },
            discard: 1000,
            iterates: 800000,
            fit: true,
            window: { xMin: -2, xMax: 2, yMin: -2, yMax: 2 },
            cells: 600,
            ...attractor,
          },
        },
      }),
    ),
  );
const clifford = iterated({}).attractor;
assert.deepEqual(iterated({}).attractor, clifford);
assert.equal(
  clifford.counts.reduce((sum, n) => sum + n, 0),
  800000,
);
assert.equal(clifford.accumulated, 800000);
assert.equal(clifford.outside, 0);
assert.equal(clifford.escape, 0);
assert.equal(clifford.counts.length, clifford.columns * clifford.rows);
assert.equal(Math.max(clifford.columns, clifford.rows), 600);
assert.equal(
  clifford.counts.reduce((m, n) => Math.max(m, n), 0),
  clifford.max,
);
const { window } = clifford;
assert.ok(window.xMin >= -2 && window.xMax <= 2);
assert.ok(window.yMin >= -1.7 && window.yMax <= 1.7);
assert.equal(clifford.orbit.length, config.lines + 1);
clifford.orbit.slice(1).forEach(({ x, y }, k) => {
  const p = clifford.orbit[k];
  assert.ok(
    Math.abs(x - (Math.sin(-1.4 * p.y) + Math.cos(-1.4 * p.x))) < 1e-14,
  );
  assert.ok(
    Math.abs(y - (Math.sin(1.6 * p.x) + 0.7 * Math.cos(1.6 * p.y))) < 1e-14,
  );
});
const henon = iterated({
  map: "henon",
  a: 1.4,
  b: 0.3,
  start: { x: 2, y: 0 },
  discard: 1,
  iterates: 100,
}).attractor;
assert.deepEqual([henon.escape, henon.accumulated], [4, 2]);
assert.match(iterated({ iterates: 5000001 }).error, /accumulate 0–5,000,000/);
console.log(
  "WASM bridge: analytic ellipse, pedal cardioid, contrapedal circle, orthotomic cardioid, circle offsets, offset stack with circles, astroid roulette, rolling epicycloid, rolling ellipses, circle chords, circles through a focus, a circle inverted into a line, an inverted pedal, an involute of an evolute, a Fourier deltoid, a Lissajous figure, a heptagon pursuit, rotation trajectories, Cassini ovals, Clifford and Hénon densities, and invalid JSON passed.",
);
// A spatial result arrives as its JSON and its meshes, typed views on one
// buffer (cmd/wasm/mesh.go): the curve mesh always, indexed, with seven
// numbers per vertex (position, normal, phase), three vertices and one
// sample per triangle, and an implicit surface's arrays for an implicit
// study. A refusal is JSON alone.
const implicitArrays = {
  positions: Float64Array,
  normals: Float64Array,
  triangles: Int32Array,
  cut: Int32Array,
  open: Int32Array,
  crossings: Int32Array,
  twins: Int32Array,
  onCrossing: Int32Array,
};
function spatialResult(reply) {
  if (typeof reply === "string") return JSON.parse(reply);
  const result = JSON.parse(reply.json);
  assert.ok(!("error" in result));
  // The JSON leaves the arrays out; they arrive typed, on one buffer.
  assert.deepEqual(
    result.mesh,
    { vertices: null, triangles: null, sampleIndex: null },
    "the curve mesh is left out of the JSON",
  );
  const { vertices, triangles, sampleIndex } = reply.mesh;
  assert.ok(vertices instanceof Float64Array);
  assert.ok(triangles instanceof Int32Array);
  assert.ok(sampleIndex instanceof Int32Array);
  assert.equal(triangles.buffer, vertices.buffer);
  assert.equal(sampleIndex.buffer, vertices.buffer);
  assert.equal(vertices.length % 7, 0);
  // Whole triangles, each on one sample, using every vertex.
  assert.equal(triangles.length, 3 * sampleIndex.length);
  const used = new Uint8Array(vertices.length / 7);
  for (const v of triangles) {
    assert.ok(v >= 0 && v < used.length, `vertex ${v}`);
    used[v] = 1;
  }
  assert.ok(
    used.every((u) => u === 1),
    "every vertex is used",
  );
  assert.equal(reply.lifted.floats.buffer, vertices.buffer);
  restore(result, reply.lifted);
  result.mesh = reply.mesh;
  assert.equal(reply.implicit === undefined, !result.implicit);
  if (result.implicit)
    for (const [name, type] of Object.entries(implicitArrays)) {
      assert.equal(result.implicit[name], null, name);
      assert.ok(reply.implicit[name] instanceof type, name);
      assert.equal(reply.implicit[name].buffer, vertices.buffer, name);
      result.implicit[name] = reply.implicit[name];
    }
  return result;
}

// A trajectory family sends one indexed mesh on the typed buffer, with
// each additional construction and shadow restored from lifted arrays.
{
  const reply = tangentGardenSpatial(
    JSON.stringify({
      format: "field",
      construction: "canal",
      allPaths: true,
      field: {
        x: "-y",
        y: "x",
        z: "0.25",
        a: 0,
        min: 0,
        max: 2 * Math.PI,
        escape: 20,
        seeds: [
          { x: 1, y: 0, z: 0 },
          { x: 0, y: 1, z: 0 },
        ],
      },
      canal: { radius: 0.2, profile: "1", meridians: 2 },
      frame: {
        kind: "rotation-minimizing",
        reference: { x: 0, y: 0, z: 1 },
        angle: 0,
        twist: 0,
        width: 0,
        offset: 0,
        strands: 0,
        closure: "seam",
      },
      shadow: { plane: "z", at: -2, allPaths: true },
      samples: 240,
      lines: 12,
    }),
  );
  assert.equal(typeof reply, "object");
  const wire = JSON.parse(reply.json);
  assert.equal(wire.members[0].base, null);
  assert.equal(wire.shadow.family[0].curve.points, null);
  const result = spatialResult(reply);
  assert.equal(result.members.length, 1);
  assert.equal(result.shadow.family.length, 1);
  assert.equal(result.members[0].mesh.vertices.length, 0);
  assert.ok(result.mesh.triangles.length > 0);
  for (const circle of result.members[0].canal.circles) {
    assert.deepEqual(circle.center, result.field.paths[1][circle.sampleIndex]);
    assert.equal(circle.radius, 0.2);
  }
  for (const [i, p] of result.shadow.family[0].curve.points.entries())
    assert.deepEqual(p, { ...result.field.paths[1][i], z: -2 });
  console.log(
    "WASM trajectory family: shared typed mesh, lifted members and shadows passed",
  );
}
// A curve mesh's triangles corner by corner, each with its triangle's
// sample.
function* meshVertices({ vertices, triangles, sampleIndex }) {
  for (let k = 0; k < triangles.length; k++) {
    const v = triangles[k];
    const [x, y, z, nx, ny, nz, phase] = vertices.subarray(7 * v, 7 * v + 7);
    yield {
      position: { x, y, z },
      normal: { x: nx, y: ny, z: nz },
      phase,
      sampleIndex: sampleIndex[Math.floor(k / 3)],
    };
  }
}
// Corners: three per triangle.
const meshSize = (mesh) => mesh.triangles.length;
// Vertices, each shared by the triangles beside it.
const meshVertexCount = (mesh) => mesh.vertices.length / 7;
const spatial = spatialResult(
  globalThis.tangentGardenSpatial(
    JSON.stringify({
      radius: 2.4,
      tube: 0.85,
      length: 2.3,
      p: 2,
      q: 3,
      samples: 480,
      lines: 96,
    }),
  ),
);
assert.equal(spatial.base.length, 481);
assert.equal(meshSize(spatial.mesh), 5760);
// Each sheet's vertices on the curve and its edge, once per sample.
assert.equal(meshVertexCount(spatial.mesh), 2 * 2 * 481);
// The developable's two sheets of two triangles per interval run from the
// curve to its edges, each vertex at its own sample's phase.
for (const v of meshVertices(spatial.mesh)) {
  const row = Math.round(v.phase * 480);
  assert.ok(row === v.sampleIndex || row === v.sampleIndex - 1);
  const on = [spatial.base[row], spatial.minus[row], spatial.plus[row]].some(
    (p) => p.x === v.position.x && p.y === v.position.y && p.z === v.position.z,
  );
  assert.ok(on);
}
assert.equal(spatial.rulings.length, 96);
assert.deepEqual(spatial.base[0], spatial.base.at(-1));
assert.ok(Math.abs(spatial.base[0].x - 3.25) < 1e-12);
assert.ok(spatial.base.some((p) => Math.abs(p.z) > 0.8));
assert.ok(spatialResult(globalThis.tangentGardenSpatial("{")).error);
assert.ok(
  spatialResult(
    globalThis.tangentGardenSpatial(
      JSON.stringify({
        radius: 2,
        tube: 1,
        length: 1,
        p: 2.5,
        q: 3,
        samples: 480,
        lines: 96,
      }),
    ),
  ).error,
);
// Refined to a view through the bridge: a trefoil's pieces in a small
// window about its sample at t = 1, looked at from above, meet a tolerance
// of the window's own size, reported as view, while every sample stays
// on the knot; a view no finer than the study changes nothing, and one that
// is not a frame of a page is refused.
const knotView = (view) =>
  spatialResult(
    globalThis.tangentGardenSpatial(
      JSON.stringify({
        radius: 2.4,
        tube: 0.85,
        length: 2.3,
        p: 2,
        q: 3,
        samples: 240,
        lines: 24,
        construction: "none",
        adaptive: true,
        ...(view && { view }),
      }),
    ),
  );
const knotAt = (t) => {
  const h = 2.4 + 0.85 * Math.cos(3 * t);
  return {
    x: h * Math.cos(2 * t),
    y: h * Math.sin(2 * t),
    z: 0.85 * Math.sin(3 * t),
  };
};
const above = (center, half) => ({
  center,
  right: { x: 1, y: 0, z: 0 },
  up: { x: 0, y: 1, z: 0 },
  width: half,
  height: half,
});
const unviewed = knotView().adaptive.base;
const viewed = knotView(above(knotAt(1), 0.02)).adaptive.base;
assert.equal(unviewed.view, undefined);
assert.ok(Math.abs(viewed.view - 2e-4 * Math.hypot(0.02, 0.02)) < 1e-15);
assert.ok(viewed.inserted > unviewed.inserted);
assert.equal(viewed.unresolved, 0);
assert.deepEqual(
  knotView(above({ x: 0, y: 0, z: 0 }, 100)).adaptive,
  knotView().adaptive,
);
assert.match(
  knotView({ ...above(knotAt(1), 0.02), right: { x: 2, y: 0, z: 0 } }).error,
  /view/,
);
// The spatial probe between samples: the trefoil at t = 0.3, off its
// samples, lies on the torus knot ((R + r cos 3t) cos 2t, …, r sin 3t);
// the probe alone is the full study's probe, its ruling spans the tangent
// reach on either side, and a malformed one is refused.
const knotStudy = {
  radius: 2.4,
  tube: 0.85,
  length: 2.3,
  p: 2,
  q: 3,
  samples: 480,
  lines: 96,
};
const knotProbeT = 0.3;
const knotProbeOnly = JSON.parse(
  globalThis.tangentGardenSpatialProbe(
    JSON.stringify({ ...knotStudy, probe: { t: knotProbeT } }),
  ),
);
const knotProbe = spatialResult(
  globalThis.tangentGardenSpatial(
    JSON.stringify({ ...knotStudy, probe: { t: knotProbeT } }),
  ),
).probe;
assert.deepEqual(knotProbeOnly, { probe: knotProbe });
assert.equal(knotProbe.t, knotProbeT);
const knotH = 2.4 + 0.85 * Math.cos(3 * knotProbeT);
assert.ok(
  Math.hypot(
    knotProbe.point.x - knotH * Math.cos(2 * knotProbeT),
    knotProbe.point.y - knotH * Math.sin(2 * knotProbeT),
    knotProbe.point.z - 0.85 * Math.sin(3 * knotProbeT),
  ) < 1e-12,
);
assert.ok(
  Math.abs(
    Math.hypot(
      knotProbe.plus.x - knotProbe.minus.x,
      knotProbe.plus.y - knotProbe.minus.y,
      knotProbe.plus.z - knotProbe.minus.z,
    ) - 4.6,
  ) < 1e-12,
);
assert.match(
  JSON.parse(
    globalThis.tangentGardenSpatialProbe(
      JSON.stringify({ ...knotStudy, probe: { t: 99 } }),
    ),
  ).error,
  /probe/,
);
assert.ok(
  JSON.parse(globalThis.tangentGardenSpatialProbe(JSON.stringify(knotStudy)))
    .error,
);
console.log(
  "Spatial WASM bridge: knot, mesh, closure, validation, and the probe between samples passed.",
);
const spatialCustom = spatialResult(
  globalThis.tangentGardenSpatial(
    JSON.stringify({
      format: "parametric",
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "a*t",
        a: 0.25,
        min: 0,
        max: 2 * Math.PI,
      },
      length: 1,
      samples: 480,
      lines: 48,
    }),
  ),
);
assert.equal(spatialCustom.invalid, 0);
assert.equal(spatialCustom.base.length, 481);
assert.ok(Math.abs(spatialCustom.base.at(-1).z - Math.PI / 2) < 1e-12);
assert.equal(spatialCustom.diagnostics, undefined);
assert.equal(spatialCustom.surfaceDiagnostics, undefined);
// Its tangent developable, with the drawn normal sign(u)·B, has κ = 0 along
// each ruling and κ = τ/(κ|u|) = (1/4)/(2|u|) across it, on columns ±k/12
// either side of the edge of regression u = 0.
const unrolled = spatialResult(
  globalThis.tangentGardenSpatial(
    JSON.stringify({
      format: "parametric",
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "a*t",
        a: 0.25,
        min: 0,
        max: 2 * Math.PI,
      },
      length: 1,
      samples: 480,
      lines: 48,
      surfaceDiagnostics: true,
    }),
  ),
).surfaceDiagnostics;
assert.equal(unrolled.kind, "developable");
assert.equal(unrolled.u.length, 481);
assert.deepEqual(
  [
    unrolled.v.length,
    unrolled.v[0],
    unrolled.v[11],
    unrolled.v[12],
    unrolled.v[23],
  ],
  [24, -1, -1 / 12, 1 / 12, 1],
);
unrolled.v.forEach((u, k) =>
  unrolled.u.forEach((_, r) => {
    const want = 0.25 / (2 * Math.abs(u));
    assert.ok(Math.abs(unrolled.curvature[0][r][k]) < 1e-6);
    assert.ok(Math.abs(unrolled.curvature[1][r][k] / want - 1) < 5e-5);
    assert.equal(unrolled.focal[0][r][k], null);
  }),
);
assert.deepEqual(
  [unrolled.singular, unrolled.unknown, unrolled.umbilics, unrolled.clipped],
  [0, 0, 0, [481 * 24, 0]],
);
// The helix r = (2 cos t, 2 sin t, t/4): κ = 2/(4 + 1/16), τ = (1/4)/(4 + 1/16).
const probed = spatialResult(
  globalThis.tangentGardenSpatial(
    JSON.stringify({
      format: "parametric",
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "a*t",
        a: 0.25,
        min: 0,
        max: 2 * Math.PI,
      },
      construction: "none",
      length: 1,
      samples: 480,
      lines: 48,
      diagnostics: true,
    }),
  ),
).diagnostics;
assert.equal(probed.curvature.length, 481);
assert.equal(probed.min, 0);
assert.ok(Math.abs(probed.max - 2 * Math.PI) < 1e-15);
for (const k of probed.curvature) assert.ok(Math.abs(k - 2 / 4.0625) < 1e-6);
for (const k of probed.torsion) assert.ok(Math.abs(k - 0.25 / 4.0625) < 1e-5);
assert.ok(Math.hypot(probed.center[0].x, probed.center[0].y) < 0.1);
assert.deepEqual([probed.flat, probed.unknown, probed.clipped], [0, 0, 0]);
const flat = spatialResult(
  globalThis.tangentGardenSpatial(
    JSON.stringify({
      format: "parametric",
      curve: { x: "t", y: "2*t", z: "0", a: 1, min: -1, max: 1 },
      construction: "none",
      length: 1,
      samples: 240,
      lines: 12,
      diagnostics: true,
    }),
  ),
).diagnostics;
assert.equal(flat.flat, 241);
assert.ok(
  flat.normal.every((n) => n === null) && flat.torsion.every((t) => t === null),
);
assert.equal(spatialCustom.mesh.sampleIndex.at(-1), 480);
assert.equal(spatialCustom.rulings.at(-1).sampleIndex, 480);
assert.ok(spatialCustom.bounds.radius > 2);
console.log("Spatial custom-expression WASM bridge passed.");
// Refining between samples: the line (t, 0.01, 0) inverts in the unit sphere
// to the circle through the origin with center (0, 50, 0). The refined image
// stays on it, joined, and reaches its far point (0, 100, 0).
const nearMiss = (adaptive) =>
  spatialResult(
    globalThis.tangentGardenSpatial(
      JSON.stringify({
        format: "parametric",
        curve: { x: "t", y: "0.01", z: "0", a: 1, min: -3, max: 3 },
        construction: "inversion",
        inversion: { center: { x: 0, y: 0, z: 0 }, radius: 1, input: "base" },
        length: 1,
        samples: 240,
        lines: 12,
        adaptive,
      }),
    ),
  );
assert.equal(nearMiss(false).adaptive, undefined);
const refinedImage = nearMiss(true).adaptive.image;
assert.ok(refinedImage.inserted > 0 && !refinedImage.exhausted);
assert.equal(refinedImage.points.length, refinedImage.at.length);
assert.ok(refinedImage.points.every((p) => p !== null));
assert.ok(
  refinedImage.points.every(
    (p) => Math.abs(Math.hypot(p.x, p.y - 50, p.z) - 50) < 1e-7,
  ),
);
assert.ok(Math.max(...refinedImage.points.map((p) => p.y)) > 99.999);
console.log("Spatial refinement WASM bridge passed.");
// Helix involute family: s = k t with k = √(4 + 1/9); each member lies in
// the plane z = c/(3k), with its string reaching back to the curve.
const helixInvolute = (
  involute,
  adaptive = false,
  samples = 480,
  max = 2 * Math.PI,
) =>
  spatialResult(
    globalThis.tangentGardenSpatial(
      JSON.stringify({
        format: "parametric",
        construction: "involute",
        involute,
        curve: {
          x: "2*cos(t)",
          y: "2*sin(t)",
          z: "t/3",
          a: 1,
          min: 0,
          max,
        },
        samples,
        lines: 25,
        adaptive,
      }),
    ),
  );
const unwound = helixInvolute({
  anchor: 0,
  offset: 0,
  family: { enabled: true, from: -1, to: 2, count: 4 },
});
const speed = Math.sqrt(4 + 1 / 9);
[-1, 0, 1, 2].forEach((c, k) =>
  assert.ok(Math.abs(unwound.involute.members[k].offset - c) < 1e-15),
);
for (const member of unwound.involute.members)
  for (const p of member.points)
    assert.ok(Math.abs(p.z - member.offset / (3 * speed)) < 1e-9);
assert.equal(unwound.involute.strings.length, 25);
assert.equal(unwound.involute.unreached, 0);
assert.equal(meshSize(unwound.mesh), 0);
assert.equal(unwound.rulings.length, 0);
assert.ok(unwound.bounds.radius > speed * 2 * Math.PI - 2);
// Refined, every member's points between samples stay on its unwound
// circle's involute: in its plane, at √(4 + (2(c − kt)/k)²) from the axis.
const refinedUnwound = helixInvolute(
  {
    anchor: 0,
    offset: 0,
    family: { enabled: true, from: -1, to: 6, count: 2 },
  },
  true,
  240,
  4 * Math.PI,
);
assert.equal(refinedUnwound.adaptive.involute.length, 2);
refinedUnwound.adaptive.involute.forEach((path, k) => {
  const c = refinedUnwound.involute.members[k].offset;
  assert.equal(path.points.length, path.at.length);
  path.points.forEach((p, j) => {
    const t = (4 * Math.PI * path.at[j]) / 240;
    assert.ok(Math.abs(p.z - c / (3 * speed)) < 1e-9);
    const radius = Math.hypot(2, (2 * (c - speed * t)) / speed);
    assert.ok(Math.abs(Math.hypot(p.x, p.y) - radius) < 1e-7);
  });
});
assert.ok(refinedUnwound.adaptive.involute.every((path) => path.inserted > 0));
assert.match(
  helixInvolute({ anchor: 7, offset: 0, family: { enabled: false } }).error,
  /anchor/,
);
console.log("Spatial involute-family WASM bridge passed.");

// Spatial projection of a helix: independently known unit tangent, including
// an out-of-plane pole. Transport keeps feet and sample correspondences.
for (const construction of ["tangent-foot", "orthotomic"]) {
  const pole = { x: 1, y: -2, z: 3 };
  const q = spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        format: "parametric",
        construction,
        pole,
        curve: {
          x: "2*cos(t)",
          y: "2*sin(t)",
          z: "t/3",
          min: -Math.PI,
          max: Math.PI,
          a: 1,
        },
        samples: 480,
        lines: 24,
      }),
    ),
  );
  assert.equal(q.invalid, 0);
  assert.equal(q.projection.invalid, 0);
  assert.equal(q.projection.constructions.length, 24);
  assert.equal(q.projection.points.length, 481);
  assert.equal(meshSize(q.mesh), 0);
  q.projection.feet.forEach((h, i) => {
    const t = -Math.PI + (2 * Math.PI * i) / 480,
      k = Math.sqrt(4 + 1 / 9);
    const r = { x: 2 * Math.cos(t), y: 2 * Math.sin(t), z: t / 3 };
    const v = {
      x: (-2 * Math.sin(t)) / k,
      y: (2 * Math.cos(t)) / k,
      z: 1 / (3 * k),
    };
    const d =
      (pole.x - r.x) * v.x + (pole.y - r.y) * v.y + (pole.z - r.z) * v.z;
    for (const axis of ["x", "y", "z"]) {
      assert.ok(Math.abs(h[axis] - r[axis] - d * v[axis]) < 1e-8);
      assert.ok(
        Math.abs(
          q.projection.points[i][axis] -
            (construction === "tangent-foot"
              ? h[axis]
              : 2 * h[axis] - pole[axis]),
        ) < 1e-12,
      );
    }
  });
  for (const s of q.projection.constructions) {
    assert.deepEqual(s.contact, q.base[s.sampleIndex]);
    assert.deepEqual(s.foot, q.projection.feet[s.sampleIndex]);
    assert.deepEqual(s.image, q.projection.points[s.sampleIndex]);
  }
  // A regular helix has no cusp to cross: the base's breaks stand.
  assert.equal(q.projection.breaks, undefined);
  assert.equal(q.projection.crossed, undefined);
}
console.log(
  "WASM spatial projections: helix feet, half-turns and sample identities passed",
);
// Across the semicubical parabola's cusp at t = 0, sample 240, the tangent
// line is the x-axis, along r″(0) = (2, 0, 0): the projection carries its
// own breaks, joined there, and the foot (0.5, 0, 0) where the base has no
// tangent.
for (const construction of ["tangent-foot", "orthotomic"]) {
  const q = spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        format: "parametric",
        construction,
        pole: { x: 0.5, y: 0.5, z: 0.3 },
        curve: { x: "t^2", y: "t^3", z: "0", min: -1, max: 1, a: 1 },
        samples: 480,
        lines: 24,
      }),
    ),
  );
  assert.equal(q.base[240], null);
  assert.ok(q.breaks[240] && q.breaks[241]);
  assert.equal(q.projection.crossed, 1);
  assert.ok(q.projection.breaks.every((b) => !b));
  const want =
    construction === "tangent-foot"
      ? { x: 0.5, y: 0, z: 0 }
      : { x: 0.5, y: -0.5, z: -0.3 };
  for (const axis of ["x", "y", "z"])
    assert.ok(Math.abs(q.projection.points[240][axis] - want[axis]) < 1e-9);
}
// Inverted in the sphere of center (0, 1, 1) and radius 2, the tangent-foot
// curve runs on through the cusp too: the image is joined there, its source
// is the limit foot p = (0.5, 0, 0), and the image is that foot's,
// J = O + R²(p − O)/|p − O|² = (0, 1, 1) + (16/9)(0.5, −1, −1).
{
  const q = spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        format: "parametric",
        construction: "inversion",
        pole: { x: 0.5, y: 0.5, z: 0.3 },
        inversion: {
          center: { x: 0, y: 1, z: 1 },
          radius: 2,
          input: "tangent-foot",
        },
        curve: { x: "t^2", y: "t^3", z: "0", min: -1, max: 1, a: 1 },
        samples: 480,
        lines: 24,
      }),
    ),
  );
  assert.equal(q.base[240], null);
  assert.ok(q.breaks[240] && q.breaks[241]);
  assert.equal(q.inversion.crossed, 1);
  assert.equal(q.inversion.crossings, 0);
  assert.ok(q.inversion.breaks.every((b) => !b));
  const source = { x: 0.5, y: 0, z: 0 };
  const image = { x: 8 / 9, y: 1 - 16 / 9, z: 1 - 16 / 9 };
  for (const axis of ["x", "y", "z"]) {
    assert.ok(Math.abs(q.inversion.source[240][axis] - source[axis]) < 1e-9);
    assert.ok(Math.abs(q.inversion.points[240][axis] - image[axis]) < 1e-9);
  }
}
console.log("WASM spatial projections across a base cusp passed");
// Sphere inversion: a circle through the center becomes the line x = R²/2,
// broken once where the source passes through the center between samples.
const sphereInversion = (inversion, extra = {}) =>
  spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        format: "parametric",
        construction: "inversion",
        pole: { x: 1, y: -2, z: 3 },
        inversion,
        curve: {
          x: "1+cos(t)",
          y: "sin(t)",
          z: "0",
          min: 0,
          max: 2 * Math.PI + 0.01,
          a: 1,
        },
        samples: 480,
        lines: 24,
        ...extra,
      }),
    ),
  );
{
  const q = sphereInversion({
    center: { x: 0, y: 0, z: 0 },
    radius: 1,
    input: "base",
  });
  assert.equal(meshSize(q.mesh), 0);
  assert.equal(q.inversion.points.length, 481);
  assert.equal(q.inversion.crossings, 1);
  assert.equal(q.inversion.invalid, 0);
  assert.deepEqual(
    q.inversion.breaks.flatMap((b, i) => (b ? [i] : [])),
    [240],
  );
  for (const p of q.inversion.points) assert.ok(Math.abs(p.x - 0.5) < 1e-9);
  for (const s of q.inversion.correspondences) {
    assert.deepEqual(s.source, q.inversion.source[s.sampleIndex]);
    assert.deepEqual(s.image, q.inversion.points[s.sampleIndex]);
  }
  // Orthotomic input: every image lies on the ray from the center through
  // its source with |OJ||OS| = R².
  const center = { x: 0.2, y: 0.1, z: -0.4 };
  const d = sphereInversion({ center, radius: 2, input: "orthotomic" });
  d.inversion.points.forEach((p, i) => {
    const s = d.inversion.source[i];
    if (!p) return;
    const a = ["x", "y", "z"].map((k) => s[k] - center[k]),
      b = ["x", "y", "z"].map((k) => p[k] - center[k]);
    const norm = (v) => Math.hypot(...v);
    assert.ok(Math.abs(norm(a) * norm(b) - 4) < 1e-9);
    assert.ok(a.reduce((sum, v, k) => sum + v * b[k], 0) > 0);
  });
  assert.match(
    sphereInversion({ center: { x: 0, y: 0, z: 0 }, radius: 0, input: "base" })
      .error,
    /radius/,
  );
}
console.log(
  "WASM sphere inversion: center passage, derived input and validation passed",
);
// Composition: an involute built on the tangent-foot curve of the unit
// circle from a point on it, the cardioid, which stops at its cusp t = π.
{
  const composed = (extra) =>
    spatialResult(
      tangentGardenSpatial(
        JSON.stringify({
          format: "parametric",
          construction: "involute",
          input: "tangent-foot",
          pole: { x: -1, y: 0, z: 0 },
          involute: {
            anchor: 0,
            offset: 1.5,
            family: { enabled: false, from: 0, to: 1, count: 2 },
          },
          curve: {
            x: "cos(t)",
            y: "sin(t)",
            z: "0",
            min: 0,
            max: 2 * Math.PI,
            a: 1,
          },
          samples: 481,
          lines: 24,
          ...extra,
        }),
      ),
    );
  const q = composed({});
  assert.equal(q.composition.input, "tangent-foot");
  assert.equal(q.composition.cusps, 1);
  assert.equal(q.composition.curve.length, 482);
  assert.deepEqual(
    q.breaks.flatMap((b, i) => (b ? [i] : [])),
    [241],
  );
  assert.ok(q.composition.breaks.every((b) => !b));
  q.base.forEach((p, i) => {
    const t = (2 * Math.PI * i) / 481;
    assert.ok(Math.abs(p.x - (Math.cos(t) - Math.sin(t) ** 2)) < 1e-9);
    assert.ok(Math.abs(p.y - Math.sin(t) * (1 + Math.cos(t))) < 1e-9);
  });
  for (const s of q.composition.constructions) {
    assert.deepEqual(s.contact, q.composition.curve[s.sampleIndex]);
    assert.deepEqual(s.image, q.base[s.sampleIndex]);
  }
  assert.equal(q.involute.unreached, 241);
  assert.equal(composed({ input: "base" }).composition, undefined);
  assert.match(composed({ input: "evolute" }).error, /input curve/);
}
console.log(
  "WASM composition: cardioid input, its cusp, connectors and validation passed",
);
// Composition on an involute: a developable built on the involute of the
// helix (2 cos t, 2 sin t, t/2) from t₀ = 0.7 with c = 1.3. The involute is
// an involute of a circle in the plane z = 0.35 + 0.65/w, w = √4.25, with
// one cusp where s = w(t − t₀) = c; each string runs along the helix's
// tangent, |c − s| long.
{
  const w = Math.hypot(2, 0.5);
  const unwound = (extra) =>
    spatialResult(
      tangentGardenSpatial(
        JSON.stringify({
          format: "parametric",
          construction: "developable",
          input: "involute",
          unwinding: { anchor: 0.7, offset: 1.3 },
          pole: { x: 0, y: 0, z: 0 },
          length: 1,
          curve: {
            x: "2*cos(t)",
            y: "2*sin(t)",
            z: "t/2",
            min: -2 * Math.PI,
            max: 2 * Math.PI,
            a: 1,
          },
          samples: 480,
          lines: 24,
          ...extra,
        }),
      ),
    );
  const q = unwound({});
  assert.equal(q.composition.input, "involute");
  assert.equal(q.composition.cusps, 1);
  assert.equal(q.composition.unreached, 0);
  q.base.forEach((p, i) => {
    const t = -2 * Math.PI + (4 * Math.PI * i) / 480;
    const length = 1.3 - w * (t - 0.7);
    const x = 2 * Math.cos(t) - (length * 2 * Math.sin(t)) / w;
    const y = 2 * Math.sin(t) + (length * 2 * Math.cos(t)) / w;
    assert.ok(Math.hypot(p.x - x, p.y - y) < 1e-8, `involute sample ${i}`);
    assert.ok(Math.abs(p.z - (0.35 + 0.65 / w)) < 1e-8);
  });
  for (const s of q.composition.constructions) {
    assert.deepEqual(s.foot, s.contact);
    assert.deepEqual(s.image, q.base[s.sampleIndex]);
  }
  const refused = unwound({ unwinding: { anchor: 9, offset: 1 } });
  assert.match(refused.error, /input's anchor/);
  // A validation error names the field it is about, for the notebook to
  // show beside that control; an error about the whole study names none.
  assert.equal(refused.field, "unwinding.anchor");
  const still = unwound({
    input: "base",
    curve: { x: "0", y: "0", z: "0", min: 0, max: 1, a: 1 },
  });
  assert.match(still.error, /no regular finite samples/);
  assert.equal("field" in still, false);
}
console.log(
  "WASM composition on an involute: the helix's planar involute, its cusp, strings and validation passed",
);
// Composition on a coil: a tube around the coil of the unit circle, a
// closed harmonic curve, at d = 0.3 and θ₀ = 0.4, winding five turns. The
// circle's transported normal is e_z and T × e_z its outward radius, so the
// coil is (1 + d sin θ)(cos t, sin t, 0) + d cos θ e_z, θ = θ₀ + 5t, which
// closes, and the tube around it closes too.
{
  const coiled = (extra) =>
    spatialResult(
      tangentGardenSpatial(
        JSON.stringify({
          format: "harmonic",
          construction: "canal",
          input: "coil",
          coil: { radius: 0.3, angle: 0.4, turns: 5 },
          canal: { radius: 0.05, profile: "1", meridians: 3 },
          frame: {
            kind: "rotation-minimizing",
            reference: { x: 0, y: 0, z: 1 },
            closure: "distribute",
          },
          harmonic: {
            center: { x: 0, y: 0, z: 0 },
            terms: [
              {
                frequency: 1,
                cosine: { x: 1, y: 0, z: 0 },
                sine: { x: 0, y: 1, z: 0 },
              },
            ],
            min: 0,
            max: 2 * Math.PI,
          },
          samples: 480,
          lines: 24,
          ...extra,
        }),
      ),
    );
  const q = coiled({});
  assert.equal(q.composition.input, "coil");
  assert.equal(q.composition.cusps, 0);
  assert.equal(q.canal.closed, true);
  q.base.forEach((p, i) => {
    const t = (2 * Math.PI * i) / 480;
    const theta = 0.4 + 5 * t;
    const h = 1 + 0.3 * Math.sin(theta);
    const want = [h * Math.cos(t), h * Math.sin(t), 0.3 * Math.cos(theta)];
    assert.ok(
      Math.hypot(p.x - want[0], p.y - want[1], p.z - want[2]) < 1e-8,
      `coil sample ${i}`,
    );
  });
  for (const s of q.composition.constructions) {
    assert.deepEqual(s.foot, s.contact);
    const arm = Math.hypot(
      s.image.x - s.contact.x,
      s.image.y - s.contact.y,
      s.image.z - s.contact.z,
    );
    assert.ok(Math.abs(arm - 0.3) < 1e-12);
  }
  const refused = coiled({ coil: { radius: 0.3, angle: 0, turns: 500 } });
  assert.match(refused.error, /coil's turns/);
  assert.equal(refused.field, "coil.turns");
}
console.log(
  "WASM composition on a coil: the circle's coil, its closed tube, arms and validation passed",
);
// Spatial harmonic generator: one term traces the ellipse c₀ + A cos t +
// B sin t, closed over 2π; an incommensurate pair is left open.
const spatialHarmonic = (terms, min, max) =>
  spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        format: "harmonic",
        construction: "developable",
        length: 1,
        harmonic: { center: { x: 1, y: 2, z: 3 }, terms, min, max },
        samples: 480,
        lines: 24,
      }),
    ),
  );
{
  const ellipse = spatialHarmonic(
    [
      {
        frequency: 1,
        cosine: { x: 2, y: 0, z: 0 },
        sine: { x: 0, y: 0, z: 1 },
      },
    ],
    0,
    2 * Math.PI,
  );
  assert.equal(ellipse.harmonic.period, 2 * Math.PI);
  assert.equal(ellipse.harmonic.closed, true);
  assert.deepEqual(ellipse.base[480], ellipse.base[0]);
  for (const p of ellipse.base) {
    assert.ok(Math.abs(p.y - 2) < 1e-12);
    assert.ok(Math.abs(((p.x - 1) / 2) ** 2 + (p.z - 3) ** 2 - 1) < 1e-12);
  }
  assert.equal(ellipse.harmonic.positions.length, 24);
  for (const s of ellipse.harmonic.positions)
    assert.deepEqual(s.point, ellipse.base[s.sampleIndex]);
  const open = spatialHarmonic(
    [
      {
        frequency: 1,
        cosine: { x: 2, y: 0, z: 0 },
        sine: { x: 0, y: 2, z: 0 },
      },
      {
        frequency: Math.SQRT2,
        cosine: { x: 0, y: 0, z: 0.5 },
        sine: { x: 0, y: 0, z: 0 },
      },
    ],
    0,
    20,
  );
  assert.equal(open.harmonic.period, 0);
  assert.equal(open.harmonic.closed, false);
  assert.equal("chains" in open.harmonic, false);
  // With the curve probe's diagnostics, the chain at every sample, for the
  // probe to draw at its own: from c₀, through each term, to the point.
  const probed = spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        format: "harmonic",
        construction: "none",
        length: 1,
        harmonic: {
          center: { x: 1, y: 2, z: 3 },
          terms: [
            {
              frequency: 1,
              cosine: { x: 2, y: 0, z: 0 },
              sine: { x: 0, y: 0, z: 1 },
            },
            {
              frequency: -3,
              cosine: { x: 0, y: 0.5, z: 0 },
              sine: { x: 0.5, y: 0, z: 0 },
            },
          ],
          min: 0,
          max: 2 * Math.PI,
        },
        samples: 480,
        lines: 24,
        diagnostics: true,
      }),
    ),
  );
  assert.equal(probed.harmonic.chains.length, 481);
  probed.harmonic.chains.forEach((s, i) => {
    const t = i === 480 ? 0 : (2 * Math.PI * i) / 480;
    assert.equal(s.sampleIndex, i);
    assert.deepEqual(s.joints[0], { x: 1, y: 2, z: 3 });
    assert.ok(Math.abs(s.joints[1].x - (1 + 2 * Math.cos(t))) < 1e-12);
    assert.ok(Math.abs(s.joints[1].z - (3 + Math.sin(t))) < 1e-12);
    for (const axis of ["x", "y", "z"])
      assert.ok(Math.abs(s.point[axis] - probed.base[i][axis]) < 1e-12);
  });
  assert.match(
    spatialHarmonic(
      [
        {
          frequency: 0,
          cosine: { x: 1, y: 0, z: 0 },
          sine: { x: 0, y: 0, z: 0 },
        },
      ],
      0,
      1,
    ).error,
    /nothing turns/,
  );
}
console.log(
  "WASM spatial harmonics: ellipse, closure, open arc and validation passed",
);
// Framed ribbon: a unit circle is planar, so its rotation-minimizing normal
// stays e_z; one turn of twist from θ₀ = 0 carries D = cos θ U + sin θ V
// around the tangent, and the loop closes without a seam.
const spatialFrame = (frame, study = {}) =>
  spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        format: "harmonic",
        construction: "framed",
        harmonic: {
          center: { x: 0, y: 0, z: 0 },
          terms: [
            {
              frequency: 1,
              cosine: { x: 1, y: 0, z: 0 },
              sine: { x: 0, y: 1, z: 0 },
            },
          ],
          min: 0,
          max: 2 * Math.PI,
        },
        frame: {
          kind: "rotation-minimizing",
          reference: { x: 0, y: 0, z: 1 },
          angle: 0,
          twist: 1,
          offset: 0.5,
          width: 0.25,
          strands: 2,
          closure: "seam",
          ...frame,
        },
        samples: 480,
        lines: 24,
        ...study,
      }),
    ),
  );
{
  // A ribbon of width 0 is no surface: its mesh arrives empty, still typed.
  const thread = spatialFrame({ width: 0 });
  assert.equal(meshSize(thread.mesh), 0);
  assert.equal(thread.mesh.vertices.length, 0);
  const ring = spatialFrame({});
  const q = ring.frame;
  // The ribbon's two triangles per interval, each vertex on an edge at
  // its own sample's phase.
  assert.equal(meshSize(ring.mesh), 480 * 6);
  for (const v of meshVertices(ring.mesh)) {
    const row = Math.round(v.phase * 480);
    assert.ok(row === v.sampleIndex || row === v.sampleIndex - 1);
    const edge = [ring.minus[row], ring.plus[row]].some(
      (p) =>
        Math.hypot(
          p.x - v.position.x,
          p.y - v.position.y,
          p.z - v.position.z,
        ) === 0,
    );
    assert.ok(edge);
    assert.ok(
      Math.abs(Math.hypot(v.normal.x, v.normal.y, v.normal.z) - 1) < 1e-12,
    );
  }
  assert.equal(q.kind, "rotation-minimizing");
  assert.equal(q.closed, true);
  assert.equal(q.holonomy, 0);
  assert.equal(q.seam, undefined);
  assert.ok(Math.abs(q.length - 2 * Math.PI) < 1e-12);
  assert.equal(q.strands.length, 2);
  assert.equal(q.frames.length, 24);
  for (const g of q.frames) {
    assert.ok(Math.abs(g.normal.z - 1) < 1e-12);
    const t = (2 * Math.PI * g.sampleIndex) / 480;
    // V = T × e_z is the outward radius; D turns from e_z toward it.
    const p = q.strands[0][g.sampleIndex];
    const want = {
      x: Math.cos(t) * (1 + 0.5 * Math.sin(t)),
      y: Math.sin(t) * (1 + 0.5 * Math.sin(t)),
      z: 0.5 * Math.cos(t),
    };
    for (const axis of ["x", "y", "z"])
      assert.ok(Math.abs(p[axis] - want[axis]) < 1e-12, `strand at ${t}`);
  }
  assert.equal(meshSize(ring.mesh), 6 * 480);
  assert.equal(ring.rulings.length, 24);
  assert.equal(ring.frame.breaks.length, 481);
  // Half a turn cannot close: the seam reports it.
  const half = spatialFrame({ twist: 0.5 });
  assert.ok(Math.abs(Math.abs(half.frame.seam.angle) - Math.PI) < 1e-9);
  assert.match(spatialFrame({ kind: "bishop" }).error, /rotation-minimizing/);
  assert.match(spatialFrame({ strands: 13 }).error, /strands/);
  // Twisted 20 times and refined, every point of the first strand, between
  // samples too, lies on its coil r + ½(cos 20t e_z + sin 20t (T × e_z)).
  const coil = spatialFrame({ twist: 20 }, { samples: 240, adaptive: true });
  const path = coil.adaptive.strands[0];
  assert.equal(coil.adaptive.strands.length, 2);
  assert.equal(path.points.length, path.at.length);
  assert.ok(path.inserted > 0);
  path.points.forEach((p, j) => {
    const t = (2 * Math.PI * path.at[j]) / 240;
    const want = {
      x: Math.cos(t) * (1 + 0.5 * Math.sin(20 * t)),
      y: Math.sin(t) * (1 + 0.5 * Math.sin(20 * t)),
      z: 0.5 * Math.cos(20 * t),
    };
    for (const axis of ["x", "y", "z"])
      assert.ok(Math.abs(p[axis] - want[axis]) < 1e-9, `refined at ${t}`);
  });
}
console.log(
  "WASM framed ribbon: transported frame, twist, seam and validation passed",
);
// Two unit rings, a(t) at z = −1 and b(t + δ) at z = 1, span the hyperboloid
// x² + y² = cos²(δ/2) + z² sin²(δ/2).
const spatialRuled = (ruled, study = {}) =>
  spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        format: "harmonic",
        construction: "ruled",
        harmonic: {
          center: { x: 0, y: 0, z: -1 },
          terms: [
            {
              frequency: 1,
              cosine: { x: 1, y: 0, z: 0 },
              sine: { x: 0, y: 1, z: 0 },
            },
          ],
          min: 0,
          max: 2 * Math.PI,
        },
        ruled: {
          partner: "thread",
          thread: { x: "cos(t)", y: "sin(t)", z: "1" },
          rate: 1,
          shift: 1.3,
          ...ruled,
        },
        samples: 480,
        lines: 24,
        ...study,
      }),
    ),
  );
{
  const loom = spatialRuled({});
  const q = loom.ruled;
  assert.equal(q.partner, "thread");
  assert.equal(q.closed, true);
  assert.equal(q.developable, false);
  assert.equal(q.breaks.length, 481);
  assert.equal(loom.minus.length, 0);
  assert.equal(loom.plus.length, 481);
  assert.equal(loom.rulings.length, 24);
  assert.equal(meshSize(loom.mesh), 480 * 4 * 6);
  const k = Math.sin(0.65) ** 2;
  for (const v of meshVertices(loom.mesh)) {
    const p = v.position;
    assert.ok(
      Math.abs(p.x * p.x + p.y * p.y - Math.cos(0.65) ** 2 - p.z * p.z * k) <
        1e-12,
    );
  }
  // Chords of the circle itself, a quarter turn apart, lie in its plane.
  const chord = spatialRuled({ partner: "chord", shift: Math.PI / 2 });
  assert.equal(chord.ruled.closed, true);
  for (const r of chord.rulings)
    assert.ok(Math.abs(r.to.z + 1) < 1e-12 && Math.abs(r.from.z + 1) < 1e-12);
  // A zero shift collapses every chord.
  assert.equal(
    spatialRuled({ partner: "chord", shift: 0 }).ruled.coincident,
    480,
  );
  assert.match(spatialRuled({ partner: "loom" }).error, /second thread/);
  assert.match(spatialRuled({ rate: 101 }).error, /rate m/);
  assert.match(
    spatialRuled({ thread: { x: "a", y: "0", z: "0" } }).error,
    /b x\(t\)/,
  );
  // Run thirty times as fast and refined, every point of the partner
  // thread, between samples too, lies on its ring (cos(30t + δ),
  // sin(30t + δ), 1).
  const fast = spatialRuled({ rate: 30 }, { samples: 240, adaptive: true });
  const path = fast.adaptive.partner;
  assert.equal(path.points.length, path.at.length);
  assert.ok(path.inserted > 0);
  path.points.forEach((p, j) => {
    const s = (60 * Math.PI * path.at[j]) / 240 + 1.3;
    const want = { x: Math.cos(s), y: Math.sin(s), z: 1 };
    for (const axis of ["x", "y", "z"])
      assert.ok(Math.abs(p[axis] - want[axis]) < 1e-9, `refined at ${s}`);
  });
  assert.equal(
    spatialRuled({ rate: 30 }, { samples: 240 }).adaptive,
    undefined,
  );
}
console.log(
  "WASM ruled surface: hyperboloid, chords, collapse and validation passed",
);
// Canal surface: spheres of radius 0.5ρ(t) centered on a circle of radius 2.
// With ρ = 1 the envelope is the torus (√(x² + y²) − 2)² + z² = 1/4; a
// profile that grows faster than the center moves has no real envelope.
const spatialCanal = (canal, frame = {}, study = {}) =>
  spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        format: "harmonic",
        construction: "canal",
        harmonic: {
          center: { x: 0, y: 0, z: 0 },
          terms: [
            {
              frequency: 1,
              cosine: { x: 2, y: 0, z: 0 },
              sine: { x: 0, y: 2, z: 0 },
            },
          ],
          min: 0,
          max: 2 * Math.PI,
        },
        canal: { radius: 0.5, profile: "1", meridians: 4, ...canal },
        frame: {
          kind: "rotation-minimizing",
          reference: { x: 0, y: 0, z: 1 },
          angle: 0,
          twist: 0,
          offset: 0,
          width: 0,
          strands: 0,
          closure: "seam",
          ...frame,
        },
        samples: 480,
        lines: 24,
        ...study,
      }),
    ),
  );
{
  const torus = spatialCanal({});
  const q = torus.canal;
  // The surface probe: around each contact circle κ = −1/R, focused on the
  // core circle; across it, −cos v/(2 + 0.5 cos v) on the torus.
  assert.equal(torus.surfaceDiagnostics, undefined);
  const probe = spatialCanal(
    {},
    {},
    { surfaceDiagnostics: true },
  ).surfaceDiagnostics;
  assert.equal(probe.kind, "canal");
  assert.equal(probe.periodic, true);
  assert.equal(probe.u.length, 481);
  assert.equal(probe.v.length, 24);
  probe.points.forEach((row, r) =>
    row.forEach((p, k) => {
      const cos = (Math.hypot(p.x, p.y) - 2) / 0.5;
      assert.ok(Math.abs(probe.curvature[0][r][k] + 2) < 1e-9);
      assert.ok(
        Math.abs(probe.curvature[1][r][k] + cos / (2 + 0.5 * cos)) < 1e-6,
      );
      const f = probe.focal[0][r][k];
      assert.ok(
        Math.abs(Math.hypot(f.x, f.y) - 2) < 1e-9 && Math.abs(f.z) < 1e-9,
      );
    }),
  );
  assert.deepEqual(
    [probe.singular, probe.umbilics, probe.unknown, probe.clipped[0]],
    [0, 0, 0, 0],
  );
  // Between samples: the probe alone is the whole study's point, on the
  // torus with its closed-form curvature across, and it carries its
  // contact circle, closed, through the point.
  const between = { u: 1.2345, v: 2.1 };
  const study = (extra) =>
    JSON.stringify({
      format: "harmonic",
      construction: "canal",
      harmonic: {
        center: { x: 0, y: 0, z: 0 },
        terms: [
          {
            frequency: 1,
            cosine: { x: 2, y: 0, z: 0 },
            sine: { x: 0, y: 2, z: 0 },
          },
        ],
        min: 0,
        max: 2 * Math.PI,
      },
      canal: { radius: 0.5, profile: "1", meridians: 4 },
      frame: {
        kind: "rotation-minimizing",
        reference: { x: 0, y: 0, z: 1 },
        angle: 0,
        twist: 0,
        offset: 0,
        width: 0,
        strands: 0,
        closure: "seam",
      },
      samples: 480,
      lines: 24,
      surfaceDiagnostics: true,
      ...extra,
    });
  const pointOnly = JSON.parse(
    tangentGardenSpatialProbe(study({ surfaceProbe: between })),
  );
  const pointed = spatialResult(
    tangentGardenSpatial(study({ surfaceProbe: between })),
  );
  assert.deepEqual(pointOnly, { surfaceProbe: pointed.surfaceProbe });
  const at = pointed.surfaceProbe;
  assert.deepEqual(
    [at.kind, at.u, at.v, at.periodic],
    ["canal", [between.u], [between.v], true],
  );
  const x = at.points[0][0],
    cos = (Math.hypot(x.x, x.y) - 2) / 0.5;
  assert.ok(Math.abs(at.curvature[0][0][0] + 2) < 1e-12);
  assert.ok(Math.abs(at.curvature[1][0][0] + cos / (2 + 0.5 * cos)) < 1e-6);
  assert.equal(at.through.length, 49);
  assert.ok(
    Math.hypot(
      at.through[0].x - at.through[48].x,
      at.through[0].y - at.through[48].y,
      at.through[0].z - at.through[48].z,
    ) < 1e-12,
  );
  at.through.forEach((p) =>
    assert.ok(
      Math.abs((Math.hypot(p.x, p.y) - 2) ** 2 + p.z ** 2 - 0.25) < 1e-12,
    ),
  );
  assert.match(
    JSON.parse(
      tangentGardenSpatialProbe(study({ surfaceProbe: { u: 1, v: 7 } })),
    ).error,
    /outside/,
  );
  assert.equal(q.constant, true);
  assert.equal(q.closed, true);
  assert.equal(q.imaginary, 0);
  assert.equal(q.breaks.length, 481);
  assert.equal(q.meridians.length, 4);
  assert.equal(q.circles.length, 24);
  assert.equal(torus.frame.kind, "rotation-minimizing");
  assert.equal(torus.minus.length, 0);
  assert.equal(torus.rulings.length, 0);
  assert.equal(
    meshSize(torus.mesh),
    480 * 24 * 6 + (2 * q.circles.length - 2) * 24 * 3,
  );
  // Each regular ring has 24 segments, each displayed contact ring 48,
  // plus the closing point. The seam ring is stored at both ends.
  assert.equal(meshVertexCount(torus.mesh), 481 * 25 + q.circles.length * 24);
  for (const v of meshVertices(torus.mesh)) {
    const p = v.position;
    assert.ok(
      Math.abs((Math.hypot(p.x, p.y) - 2) ** 2 + p.z ** 2 - 0.25) < 1e-12,
    );
    // The normal (p − c)/R points away from the core circle, and the
    // vertex's phase is its ring's sample, at or before the quad's sample.
    const r = Math.hypot(p.x, p.y);
    const c = { x: (2 * p.x) / r, y: (2 * p.y) / r, z: 0 };
    assert.ok(
      Math.hypot(
        v.normal.x - (p.x - c.x) / 0.5,
        v.normal.y - (p.y - c.y) / 0.5,
        v.normal.z - p.z / 0.5,
      ) < 1e-9,
    );
    const ring = v.phase * 480;
    assert.ok(Math.abs(ring - Math.round(ring)) < 1e-9);
    assert.ok(Math.round(ring) <= v.sampleIndex && v.sampleIndex <= 480);
  }
  for (const g of q.circles) {
    assert.equal(g.real, true);
    assert.equal(g.radius, 0.5);
    assert.equal(g.points.length, 49);
  }
  // R′ = 0.5·4·cos(4t) reaches 2 = v: collapse where equal, gaps beyond.
  const beads = spatialCanal({ profile: "1+1.2*sin(4*t)" });
  assert.ok(beads.canal.imaginary > 0);
  assert.equal(beads.canal.constant, false);
  assert.ok(Math.abs(beads.canal.steepest - 1.2) < 1e-9);
  assert.ok(beads.canal.circles.some((g) => !g.real && g.points.length === 0));
  assert.ok(beads.omitted > 0);
  // The mesh breaks where the envelope is lost: no quad spans a gap, and
  // the samples beyond it carry no triangles.
  const rings = new Set();
  for (const v of meshVertices(beads.mesh)) {
    const ring = Math.round(v.phase * 480);
    rings.add(ring);
    for (let i = ring + 1; i <= v.sampleIndex; i++)
      assert.equal(beads.canal.breaks[i], false);
  }
  assert.ok(meshSize(beads.mesh) > 0);
  assert.ok(rings.size < 481);
  assert.match(spatialCanal({ radius: 0 }).error, /radius R/);
  assert.match(spatialCanal({ meridians: 13 }).error, /meridians/);
  assert.match(spatialCanal({ profile: "a*t" }).error, /ρ\(t\)/);
  assert.match(spatialCanal({}, { closure: "trim" }).error, /closure/);
  // Twisted 30 times round 240 samples and refined, every point of a
  // meridian, between samples too, lies on its winding round the torus:
  // c + 0.5(cos θ e_z + sin θ (T × e_z)), θ = 2πk/3 + 30t.
  const wound = spatialCanal(
    { meridians: 3 },
    { twist: 30 },
    { samples: 240, adaptive: true },
  );
  assert.equal(wound.adaptive.meridians.length, 3);
  wound.adaptive.meridians.forEach((path, k) => {
    assert.equal(path.points.length, path.at.length);
    assert.ok(path.inserted > 0);
    path.points.forEach((p, j) => {
      const s = (2 * Math.PI * path.at[j]) / 240;
      const theta = (2 * Math.PI * k) / 3 + 30 * s;
      const out = 2 + 0.5 * Math.sin(theta);
      const want = {
        x: out * Math.cos(s),
        y: out * Math.sin(s),
        z: 0.5 * Math.cos(theta),
      };
      for (const axis of ["x", "y", "z"])
        assert.ok(Math.abs(p[axis] - want[axis]) < 1e-9, `refined at ${s}`);
    });
  });
  assert.equal(
    spatialCanal({ meridians: 3 }, { twist: 30 }, { samples: 240 }).adaptive,
    undefined,
  );
  // Refined along the curve too, the torus gains a ring of 25 vertices at
  // each column, every one on the torus, and the meridians are unchanged.
  const ringed = spatialCanal(
    { meridians: 3 },
    { twist: 30 },
    { samples: 240, adaptive: true, adaptiveSurface: true },
  );
  assert.ok(ringed.adaptive.columns > 0);
  assert.equal(
    meshVertexCount(ringed.mesh),
    (meshVertexCount(wound.mesh) / 25 + ringed.adaptive.columns) * 25,
  );
  const v = ringed.mesh.vertices;
  for (let k = 0; k < v.length; k += 7) {
    const off = Math.hypot(Math.hypot(v[k], v[k + 1]) - 2, v[k + 2]);
    assert.ok(Math.abs(off - 0.5) < 1e-9, `ring vertex ${k / 7} off the torus`);
  }
  assert.deepEqual(ringed.adaptive.meridians, wound.adaptive.meridians);
}
console.log(
  "WASM canal surface: torus, lost envelope, refined meridians and surface, and validation passed",
);
const spatialField = (field, construction = "none") =>
  spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        format: "field",
        construction,
        field: {
          x: "-y",
          y: "x",
          z: "a",
          seeds: [
            { x: 1, y: 0, z: 0 },
            { x: -1, y: 0, z: 0 },
            { x: 30, y: 0, z: 0 },
          ],
          escape: 10,
          min: 0,
          max: 4 * Math.PI,
          a: 0.25,
          ...field,
        },
        length: 1,
        samples: 480,
        lines: 24,
      }),
    ),
  );
{
  // The rising vortex: helices (cos(φ + t), sin(φ + t), t/4), all indexed
  // by the same times; a seed outside the escape sphere never starts.
  const vortex = spatialField({});
  const q = vortex.field;
  assert.equal(q.paths.length, 3);
  assert.equal(q.timed, false);
  assert.deepEqual(
    q.ends.map((e) => e.reason),
    ["end", "end", "escape"],
  );
  assert.equal(q.ends[2].point, null);
  assert.ok(q.paths[2].every((p) => p === null));
  for (const [k, phi] of [0, Math.PI].entries())
    q.paths[k].forEach((p, i) => {
      const t = (4 * Math.PI * i) / 480;
      assert.ok(
        Math.hypot(
          p.x - Math.cos(phi + t),
          p.y - Math.sin(phi + t),
          p.z - t / 4,
        ) < 1e-8,
      );
    });
  assert.deepEqual(vortex.base, q.paths[0]);
  assert.equal(meshSize(vortex.mesh), 0);
  assert.equal(vortex.minus.length, 0);
  assert.equal(q.arrows.length, 48);
  assert.ok(meshSize(spatialField({}, "developable").mesh) > 0);
  // Growth leaves the sphere |r| = 10 at t = ln 10.
  const growth = spatialField({ x: "x", y: "y", z: "z", max: 5 });
  assert.ok(Math.abs(growth.field.ends[0].time - Math.log(10)) < 1e-9);
  assert.equal(spatialField({ z: "t" }).field.timed, true);
  assert.match(spatialField({ z: "w" }).error, /dz\/dt/);
  assert.match(spatialField({ seeds: [] }).error, /seeds/);
  assert.match(spatialField({ escape: -1 }).error, /escape radius/);
}
console.log("WASM vector field: helices, escape and validation passed");

// The 4D engine has its own request/result contract.
const hyper = {
  mode: "section",
  angles: [0, 0, 0, 0, 0, 0],
  distance: 4,
  slice: 0,
  spread: 2,
  count: 1,
  grid: 0,
  samples: 64,
  clip: 4,
};
const h = hyperResult(globalThis.tangentGardenTesseract(JSON.stringify(hyper)));
assert.deepEqual(h.sections[0], {
  id: "section/0",
  level: 0,
  vertices: 8,
  edges: 12,
  faces: 6,
  dimension: 3,
});
assert.equal(h.paths.length, 12);
assert.equal(h.faces.length, 6);
for (const change of [
  { mode: "perspective", distance: 2 },
  { mode: "stereo", samples: 300 },
  { mode: "orthographic", grid: -1 },
  { count: 1.5 },
  { mode: "bad" },
  { angles: [0, 0, "x", 0, 0, 0] },
])
  assert.ok(
    hyperResult(
      globalThis.tangentGardenTesseract(
        JSON.stringify({ ...hyper, ...change }),
      ),
    ).error,
  );
const hyperRefused = hyperResult(
  globalThis.tangentGardenTesseract(
    JSON.stringify({ ...hyper, mode: "perspective", distance: 2 }),
  ),
);
assert.match(hyperRefused.error, /eye distance/);
assert.equal(hyperRefused.field, "distance");
for (const mode of ["perspective", "orthographic", "stereo"])
  assert.equal(
    hyperResult(
      globalThis.tangentGardenTesseract(JSON.stringify({ ...hyper, mode })),
    ).paths.length,
    32,
  );
console.log("Tesseract WASM contract passed");

const spatialPursuit = (pursuit, construction = "none") =>
  spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        format: "pursuit",
        construction,
        pursuit: {
          pursuers: [
            { x: 1, y: 0, z: 0, speed: 1 },
            { x: -0.5, y: Math.sqrt(3) / 2, z: 0, speed: 1 },
            { x: -0.5, y: -Math.sqrt(3) / 2, z: 0, speed: 1 },
          ],
          capture: 0.01,
          min: 0,
          max: 2,
          ...pursuit,
        },
        length: 1,
        samples: 480,
        lines: 24,
      }),
    ),
  );
{
  // Three equal pursuers from the unit triangle close to ε = 0.01, the gap
  // √3 r, at r = 0.01/√3, which takes (1 − r)/(v sin(π/3)).
  const triangle = spatialPursuit({});
  const q = triangle.pursuit;
  const capture = (1 - 0.01 / Math.sqrt(3)) / Math.sin(Math.PI / 3);
  assert.equal(q.paths.length, 3);
  assert.ok(Math.abs(q.capture.time - capture) < 1e-9);
  assert.equal(q.capture.target, (q.capture.pursuer + 1) % 3);
  assert.equal(q.end, q.capture.time);
  assert.equal(q.exhausted, false);
  assert.equal(q.final.length, 3);
  assert.deepEqual(triangle.base, q.paths[0]);
  q.paths.forEach((path) =>
    path.forEach((p, i) => {
      const t = (2 * i) / 480;
      if (t > q.end) assert.equal(p, null);
      else
        assert.ok(
          p.z === 0 &&
            Math.abs(Math.hypot(p.x, p.y) - (1 - t * Math.sin(Math.PI / 3))) <
              1e-9,
        );
    }),
  );
  assert.ok(
    q.polygons.length > 12 && q.polygons.every((p) => p.points.length === 3),
  );
  assert.ok(meshSize(spatialPursuit({}, "developable").mesh) > 0);
  assert.equal(spatialPursuit({ max: 0.5 }).pursuit.capture, null);
  assert.match(spatialPursuit({ pursuers: [] }).error, /2–16 pursuers/);
  assert.match(spatialPursuit({ capture: 0 }).error, /capture distance/);
}
console.log("WASM spatial pursuit: triangle, capture and validation passed");
const spatialSurface = (surface, study = {}) =>
  spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        format: "surface",
        // The curve's own fields are ignored for a surface.
        construction: "developable",
        length: -1,
        samples: 0,
        lines: 0,
        surface: {
          kind: "ellipsoid",
          a: 1.5,
          b: 1.5,
          c: 1.5,
          uMin: 0,
          uMax: 2 * Math.PI,
          vMin: -Math.PI / 2,
          vMax: Math.PI / 2,
          uSamples: 36,
          vSamples: 18,
          curves: 7,
          reverse: false,
          offset: 0.5,
          reach: 1,
          ...surface,
        },
        ...study,
      }),
    ),
  );
{
  // A sphere of radius 1.5: its offset by 0.5 is the sphere of radius 2,
  // both focal sheets collapse to the center, and its poles are chart
  // singularities.
  const round = spatialSurface({});
  const q = round.surface;
  // Every regular point of the sphere is an umbilic with κ = −1/1.5.
  assert.equal(round.surfaceDiagnostics, undefined);
  const umbilic = spatialSurface(
    {},
    { surfaceDiagnostics: true },
  ).surfaceDiagnostics;
  assert.equal(umbilic.kind, "patch");
  assert.deepEqual([umbilic.singular, umbilic.umbilics], [74, 37 * 17]);
  umbilic.curvature.flat(2).forEach((k) => {
    if (k !== null) assert.ok(Math.abs(k + 1 / 1.5) < 1e-12);
  });
  assert.ok(umbilic.direction.flat(2).every((e) => e === null));
  // Its offset, the sphere of radius 2, is an umbilic with κ = −1/2 at the
  // patch's center; the offset's probe replaces the patch's, not both.
  const parallel = spatialSurface(
    {},
    { offsetDiagnostics: true },
  ).surfaceDiagnostics;
  assert.equal(parallel.kind, "offset");
  assert.equal(parallel.distance, 0.5);
  assert.deepEqual([parallel.singular, parallel.umbilics], [74, 37 * 17]);
  parallel.curvature.flat(2).forEach((k) => {
    if (k !== null) assert.ok(Math.abs(k + 1 / 2) < 1e-12);
  });
  parallel.focal.flat(2).forEach((p) => {
    if (p) assert.ok(Math.hypot(p.x, p.y, p.z) < 1e-12);
  });
  assert.ok(parallel.folds.flat().every((f) => f === false));
  assert.match(
    tangentGardenSpatial(
      JSON.stringify({
        format: "surface",
        surface: {
          kind: "ellipsoid",
          a: 1,
          b: 1,
          c: 1,
          uMin: 0,
          uMax: 6,
          vMin: -1,
          vMax: 1,
          uSamples: 12,
          vSamples: 12,
          curves: 2,
          offset: 0.5,
          reach: 0,
        },
        surfaceDiagnostics: true,
        offsetDiagnostics: true,
      }),
    ),
    /offsetDiagnostics/,
  );
  // An oblate spheroid's second focal sheet is the surface of revolution
  // of its meridian's evolute, with a cuspidal edge over the equator, and
  // its first is the axis; a focal sheet's probe replaces the patch's.
  const evolute = spatialSurface(
    { c: 0.75, offset: 0 },
    { focalDiagnostics: 2 },
  ).surfaceDiagnostics;
  assert.equal(evolute.kind, "focal");
  assert.equal(evolute.sheet, 2);
  assert.equal(evolute.singular, 37);
  const at = evolute.points[4][12],
    foot = evolute.feet[4][12];
  const rho = ((1.5 ** 2 - 0.75 ** 2) / 1.5) * Math.cos(Math.PI / 6) ** 3;
  assert.ok(Math.abs(Math.hypot(at.x, at.y) - rho) < 1e-12);
  assert.ok(
    Math.abs(at.z + ((1.5 ** 2 - 0.75 ** 2) / 0.75) * 0.5 ** 3) < 1e-12,
  );
  assert.ok(Math.abs(foot.z - 0.75 * 0.5) < 1e-12);
  assert.ok(evolute.points[4][9] && !evolute.normals[4][9]);
  // Between samples, the probe alone and the whole study place the same
  // point on the same sheet: (u, v) itself, one row and one column, on
  // the meridian's evolute at that latitude.
  const between = { u: 0.3, v: Math.PI / 5 },
    spheroid = {
      format: "surface",
      surface: {
        kind: "ellipsoid",
        a: 1.5,
        b: 1.5,
        c: 0.75,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 36,
        vSamples: 18,
        curves: 7,
        reverse: false,
        offset: 0,
        reach: 1,
      },
      focalDiagnostics: 2,
      surfaceProbe: between,
    };
  const pointOnly = JSON.parse(
    tangentGardenSpatialProbe(JSON.stringify(spheroid)),
  );
  const pointed = spatialResult(tangentGardenSpatial(JSON.stringify(spheroid)));
  assert.deepEqual(pointOnly, { surfaceProbe: pointed.surfaceProbe });
  assert.equal(pointed.surfaceDiagnostics.kind, "focal");
  const sheetPoint = pointed.surfaceProbe;
  assert.deepEqual(
    [sheetPoint.kind, sheetPoint.sheet, sheetPoint.u, sheetPoint.v],
    ["focal", 2, [between.u], [between.v]],
  );
  const onEvolute = sheetPoint.points[0][0];
  assert.ok(
    Math.abs(
      Math.hypot(onEvolute.x, onEvolute.y) -
        ((1.5 ** 2 - 0.75 ** 2) / 1.5) * Math.cos(between.v) ** 3,
    ) < 1e-12,
  );
  assert.ok(
    Math.abs(
      onEvolute.z + ((1.5 ** 2 - 0.75 ** 2) / 0.75) * Math.sin(between.v) ** 3,
    ) < 1e-12,
  );
  assert.match(
    JSON.parse(
      tangentGardenSpatialProbe(
        JSON.stringify({ ...spheroid, surfaceProbe: { u: 7, v: 0 } }),
      ),
    ).error,
    /domain/,
  );
  const axis = spatialSurface(
    { c: 0.75, offset: 0 },
    { focalDiagnostics: 1 },
  ).surfaceDiagnostics;
  assert.equal(axis.singular, 37 * 17);
  assert.match(
    tangentGardenSpatial(
      JSON.stringify({
        format: "surface",
        surface: {
          kind: "ellipsoid",
          a: 1,
          b: 1,
          c: 1,
          uMin: 0,
          uMax: 6,
          vMin: -1,
          vMax: 1,
          uSamples: 12,
          vSamples: 12,
          curves: 2,
          offset: 0,
          reach: 0,
        },
        surfaceDiagnostics: true,
        focalDiagnostics: 1,
      }),
    ),
    /focalDiagnostics/,
  );
  assert.deepEqual(round.base, []);
  assert.equal(q.surface.points.length, 37);
  assert.equal(q.surface.points[0].length, 19);
  assert.equal(q.singular, 2 * 37);
  assert.equal(q.umbilics, 37 * 17);
  assert.deepEqual(
    q.focal.map((f) => f.shape),
    ["point", "point"],
  );
  q.offset.points.flat().forEach((p) => {
    if (p) assert.ok(Math.abs(Math.hypot(p.x, p.y, p.z) - 2) < 1e-12);
  });
  q.focal[0].points.flat().forEach((p) => {
    if (p) assert.ok(Math.hypot(p.x, p.y, p.z) < 1e-12);
  });
  assert.equal(q.lines.length, 49 - 14);
  assert.equal(q.offset.normals[0][0], null);
  // A torus: the axis and the core circle.
  const ring = spatialSurface({
    kind: "torus",
    a: 2,
    b: 0.8,
    vMin: 0,
    vMax: 2 * Math.PI,
    offset: 0,
  }).surface;
  assert.equal(ring.offset, null);
  assert.deepEqual(
    ring.focal.map((f) => f.shape),
    ["curve", "curve"],
  );
  ring.focal[1].points.flat().forEach((p) => {
    assert.ok(
      Math.abs(Math.hypot(p.x, p.y) - 2) < 1e-12 && Math.abs(p.z) < 1e-12,
    );
  });
  assert.match(spatialSurface({ kind: "klein" }).error, /unknown surface/);
  assert.match(spatialSurface({ a: 0 }).error, /semi-axes/);
  assert.match(spatialSurface({ uSamples: 240, vSamples: 61 }).error, /14,400/);
  assert.match(spatialSurface({ curves: 1 }).error, /parameter curves/);
}
console.log("WASM surface: sphere, torus and validation passed");
{
  // Geodesic threads come through the typed transport: a sphere's great
  // circles exactly, a torus's integrated threads with their unwrapped
  // chart, and refusals and unavailable surfaces by name.
  const fan = (surface, geodesics) =>
    spatialSurface({ offset: 0, reach: 0, ...surface, geodesics });
  const g = {
    u: 0,
    v: 0,
    direction: 90,
    spread: 0,
    count: 1,
    length: Math.PI * 1.5,
    samples: 64,
    selected: 1,
  };
  const round = fan({}, g).surface.geodesics;
  assert.equal(round.surface, "sphere");
  const pole = round.threads[0];
  assert.equal(pole.points.length, 65);
  // Northward from (1.5, 0, 0), over the pole at s = 3π/4.
  for (const [k, want] of [
    [0, [1.5, 0, 0]],
    [32, [0, 0, 1.5]],
    [64, [-1.5, 0, 0]],
  ])
    assert.ok(
      Math.hypot(
        pole.points[k].x - want[0],
        pole.points[k].y - want[1],
        pole.points[k].z - want[2],
      ) < 1e-12,
    );
  assert.equal(pole.u, undefined);
  const torus = {
    kind: "torus",
    a: 2,
    b: 0.8,
    c: 0,
    vMin: 0,
    vMax: 2 * Math.PI,
  };
  const woven = fan(torus, {
    ...g,
    direction: 70,
    spread: 20,
    count: 3,
    length: 40,
    samples: 400,
    selected: 2,
  }).surface.geodesics;
  assert.equal(woven.surface, "torus");
  assert.equal(woven.threads.length, 3);
  for (const th of woven.threads) {
    assert.equal(th.reason, "end");
    assert.equal(th.points.length, 401);
    assert.equal(th.u.length, 401);
    const c0 =
      th.points[0].x * th.tangents[0].y - th.points[0].y * th.tangents[0].x;
    th.points.forEach((p, k) => {
      assert.ok(
        Math.abs(Math.hypot(Math.hypot(p.x, p.y) - 2, p.z) - 0.8) < 1e-9,
      );
      const t = th.tangents[k];
      assert.ok(Math.abs(Math.hypot(t.x, t.y, t.z) - 1) < 1e-9);
      assert.ok(Math.abs(p.x * t.y - p.y * t.x - c0) < 1e-9);
    });
  }
  assert.match(fan(torus, { ...g, count: 40 }).error, /1–32 threads/);
  // A spheroid's threads are integrated over its whole surface, keeping
  // Clairaut's (X × T)·ẑ, with no chart; one 1% as tall is unavailable.
  const spheroid = fan({ c: 1 }, { ...g, direction: 40, length: 20 }).surface
    .geodesics;
  assert.equal(spheroid.surface, "ellipsoid");
  const oval = spheroid.threads[0];
  assert.equal(oval.reason, "end");
  assert.equal(oval.u, undefined);
  const k0 =
    oval.points[0].x * oval.tangents[0].y -
    oval.points[0].y * oval.tangents[0].x;
  oval.points.forEach((p, k) => {
    const t = oval.tangents[k];
    assert.ok(Math.abs((p.x ** 2 + p.y ** 2) / 2.25 + p.z ** 2 - 1) < 1e-12);
    assert.ok(Math.abs(p.x * t.y - p.y * t.x - k0) < 1e-9);
  });
  assert.match(
    fan({ c: 0.01 }, g).surface.geodesics.unavailable,
    /at least 1% of its longest/,
  );
  // A saddle's thread along its ruling u = v is a straight line, leaving
  // through a corner's edge.
  const saddle = fan(
    { kind: "paraboloid", a: 1, b: -1, uMin: -1, uMax: 1, vMin: -1, vMax: 1 },
    { ...g, direction: 45, length: 5 },
  ).surface.geodesics;
  assert.equal(saddle.surface, "paraboloid");
  const ruling = saddle.threads[0];
  assert.equal(ruling.reason, "edge");
  assert.ok(Math.abs(ruling.reached - Math.SQRT2) < 1e-12);
  ruling.points.forEach((p) =>
    assert.ok(Math.abs(p.x - p.y) < 1e-15 && Math.abs(p.z) < 1e-15),
  );
  assert.equal(ruling.u.length, ruling.points.length);
  // Without threads the surface is unchanged, and the key is absent.
  assert.ok(!("geodesics" in fan({}, undefined).surface));
  // An arrow carried around the octant triangle comes home along +z,
  // turned π/2, its arrays restored from the typed transport.
  const octant = fan(
    {},
    { ...g, transport: { path: "triangle", angle: 0, size: 0.3, arrows: 3 } },
  ).surface.geodesics.transport;
  assert.equal(octant.unavailable, undefined);
  assert.equal(octant.samples.arcs.length, 67);
  assert.deepEqual(octant.corners.length, 2);
  const home = octant.samples.vectors.at(-1);
  assert.ok(Math.hypot(home.x, home.y, home.z - 1) < 1e-14);
  assert.ok(Math.abs(octant.holonomy - Math.PI / 2) < 1e-14);
  assert.equal(octant.references.vectors.length, 3);
  // Along a torus thread it keeps its right angle to the thread.
  const along = fan(torus, {
    ...g,
    direction: 70,
    length: 40,
    samples: 400,
    transport: { path: "thread", angle: 90, size: 0.3, arrows: 0 },
  }).surface.geodesics;
  const carried = along.transport;
  assert.equal(carried.reason, "end");
  assert.equal(carried.samples.vectors.length, 401);
  carried.samples.vectors.forEach((v, k) => {
    const t = carried.samples.tangents[k];
    assert.ok(Math.abs(v.x * t.x + v.y * t.y + v.z * t.z) < 1e-9);
    assert.ok(Math.abs(Math.hypot(v.x, v.y, v.z) - 1) < 1e-9);
  });
  assert.equal(
    fan(torus, {
      ...g,
      transport: { path: "triangle", angle: 90, size: 0.3, arrows: 0 },
    }).surface.geodesics.transport.unavailable,
    "The octant triangle lies on a sphere; on this surface the arrow can follow the selected thread.",
  );
  assert.match(
    fan(
      {},
      { ...g, transport: { path: "thread", angle: 0, size: 0, arrows: 0 } },
    ).error,
    /arrow's length must be above 0/,
  );
  // On the helicoid–catenoid patch a meridian, u fixed, leaves through the
  // top edge at arc length sinh 1 − sinh(−0.5), with its chart and edge
  // through the typed transport, and the same route at every angle.
  const family = (b) => ({
    kind: "helicoid-catenoid",
    a: 1,
    b,
    c: 0,
    uMin: -1,
    uMax: 1,
    vMin: -1,
    vMax: 1,
  });
  const meridian = { ...g, u: 0.3, v: -0.5, direction: 90, length: 5 };
  const routes = [0, 1, Math.PI / 2].map(
    (b) => fan(family(b), meridian).surface.geodesics,
  );
  for (const r of routes) {
    assert.equal(r.surface, "helicoid-catenoid");
    const th = r.threads[0];
    assert.equal(th.reason, "edge");
    assert.equal(th.edge, "vMax");
    assert.ok(Math.abs(th.reached - (Math.sinh(1) - Math.sinh(-0.5))) < 1e-9);
    assert.equal(th.endV, 1);
    th.u.forEach((u, k) => {
      assert.ok(Math.abs(u - 0.3) < 1e-12);
      assert.ok(Math.abs(th.v[k] - routes[0].threads[0].v[k]) < 1e-12);
    });
  }
  // An arrow is meridianArrow along the meridian to the same edge, through the
  // typed transport; a start outside the patch is refused.
  const meridianArrow = fan(family(0), {
    ...meridian,
    transport: { path: "thread", angle: 90, size: 0.3, arrows: 3 },
  }).surface.geodesics.transport;
  assert.equal(meridianArrow.unavailable, undefined);
  assert.equal(meridianArrow.reason, "edge");
  assert.equal(meridianArrow.edge, "vMax");
  assert.ok(
    Math.abs(meridianArrow.reached - (Math.sinh(1) - Math.sinh(-0.5))) < 1e-9,
  );
  assert.ok(meridianArrow.samples.vectors.length > 2);
  for (const v of meridianArrow.samples.vectors)
    assert.ok(Math.abs(Math.hypot(v.x, v.y, v.z) - 1) < 1e-9);
  assert.match(
    fan(family(0), { ...meridian, v: 1.5 }).error,
    /start v₀ must lie in the patch/,
  );
  // The family's focal sheets come only on request, through the bridge's
  // request field; its offset folds along v = ±acosh √2 at d = 2, and
  // its ridges need the sheets.
  const plain = spatialSurface({
    ...family(0.4),
    offset: 2,
    reach: 0,
    edges: true,
  });
  assert.equal(plain.surface.focal.length, 0);
  assert.equal(plain.surface.edges.length, 2);
  for (const e of plain.surface.edges)
    for (const j of e.j)
      assert.ok(
        Math.abs(Math.abs(-1 + (j * 2) / 18) - Math.acosh(Math.SQRT2)) < 1e-9,
      );
  assert.match(
    spatialSurface({ ...family(0.4), offset: 0, reach: 0, ridges: true }).error,
    /focal sheets are off/,
  );
  const sheets = spatialSurface({
    ...family(0.4),
    offset: 0,
    reach: 0,
    focal: true,
    ridges: true,
  }).surface;
  assert.deepEqual(
    sheets.focal.map((f) => f.shape),
    ["surface", "surface"],
  );
  assert.deepEqual(
    sheets.ridges.map((r) => r.branch),
    [1, 2],
  );
}
console.log(
  "WASM geodesics: sphere, torus, family patch, transport and refusals passed; family offsets and focal sheets on request",
);
const spatialRays = (surface, rays, flags = {}) =>
  spatialResult(
    tangentGardenSpatial(
      JSON.stringify({
        ...flags,
        format: "rays",
        // The curve's fields and the surface study's offset and normal reach
        // are ignored for a ray study.
        samples: 0,
        lines: 0,
        surface: {
          kind: "paraboloid",
          a: 0.5,
          b: 0.5,
          c: 0,
          uMin: -1.5,
          uMax: 1.5,
          vMin: -1.5,
          vMax: 1.5,
          uSamples: 24,
          vSamples: 24,
          curves: 5,
          reverse: false,
          offset: -1e9,
          reach: -1e9,
          ...surface,
        },
        rays: {
          interaction: "reflect",
          n1: 1,
          n2: 1.5,
          light: "parallel",
          azimuth: 0,
          elevation: -90,
          source: { x: 0, y: 0, z: 0 },
          length: 2,
          receiver: { plane: "none", at: 0, c1: 0, c2: 0, size: 2, bins: 32 },
          ...rays,
        },
      }),
    ),
  );
{
  // Axial light reflects through the paraboloid's focus, 1/(2k) = 1 above
  // its vertex: both branches collapse to that real point.
  const dish = spatialRays({}, {});
  const q = dish.rays;
  assert.deepEqual(dish.base, []);
  assert.equal(dish.surface, undefined);
  assert.deepEqual(
    q.caustics.map((c) => [c.branch, c.virtual, c.shape]),
    [
      [1, false, "point"],
      [1, true, "none"],
      [2, false, "point"],
      [2, true, "none"],
    ],
  );
  assert.equal(q.stigmatic, 25 * 25);
  assert.equal(q.source, null);
  q.caustics[0].points.flat().forEach((p) => {
    assert.ok(Math.hypot(p.x, p.y, p.z - 1) < 1e-12);
  });
  assert.equal(q.lines.length, 25);
  // Every reflected ray passes through the focus.
  q.lines.forEach((l) => {
    const d = {
      x: l.end.x - l.point.x,
      y: l.end.y - l.point.y,
      z: l.end.z - l.point.z,
    };
    const w = { x: -l.point.x, y: -l.point.y, z: 1 - l.point.z };
    const along = (w.x * d.x + w.y * d.y + w.z * d.z) / 4;
    assert.ok(
      Math.hypot(w.x - along * d.x, w.y - along * d.y, w.z - along * d.z) <
        1e-12,
    );
  });
  // A plane mirror images a point source, virtually, behind it.
  const plane = spatialRays(
    { a: 0, b: 0 },
    { light: "point", source: { x: 0.2, y: -0.1, z: 1.5 } },
  ).rays;
  assert.deepEqual(plane.source, { x: 0.2, y: -0.1, z: 1.5 });
  assert.ok(plane.lines.length > 0 && plane.lines.every((l) => l.virtual));
  assert.ok(q.lines.every((l) => !l.virtual));
  assert.equal(plane.caustics[1].shape, "point");
  plane.caustics[1].points.flat().forEach((p) => {
    assert.ok(Math.hypot(p.x - 0.2, p.y + 0.1, p.z + 1.5) < 1e-12);
  });
  // Stopped at the caustic, each ray ends at the focus, with no extension.
  spatialRays({}, { stop: true, length: 3 }).rays.lines.forEach((l) => {
    assert.ok(Math.hypot(l.end.x, l.end.y, l.end.z - 1) < 1e-12);
    assert.deepEqual(l.back, l.point);
  });
  // Behind the mirror, nothing is lit.
  assert.equal(spatialRays({ reverse: true }, {}).rays.unlit, 25 * 25);
  assert.match(
    spatialRays({}, { light: "laser" }).error,
    /parallel or a point/,
  );
  assert.match(spatialRays({}, { length: -1 }).error, /ray length/);
  assert.match(spatialRays({ kind: "klein" }, {}).error, /unknown surface/);
  assert.equal(q.receiver, null);
  // A lamp 1 below the water's surface z = 0, shining up from n₁ = 1.33
  // into air, is totally reflected outside Snell's window, a disc of
  // radius tan θ_c where sin θ_c = 1/1.33.
  const water = spatialRays(
    { a: 0, b: 0, reverse: true },
    {
      interaction: "refract",
      n1: 1.33,
      n2: 1,
      light: "point",
      source: { x: 0, y: 0, z: -1 },
    },
  ).rays;
  const snell = Math.tan(Math.asin(1 / 1.33));
  let beyond = 0;
  for (let i = 0; i <= 24; i++)
    for (let j = 0; j <= 24; j++)
      if (Math.hypot(-1.5 + i / 8, -1.5 + j / 8) >= snell) beyond++;
  assert.equal(water.total, beyond);
  assert.ok(water.lines.some((l) => l.total));
  water.lines.forEach((l) => {
    const r = Math.hypot(l.point.x, l.point.y);
    assert.equal(l.total, r >= snell);
    // Transmitted rays leave upward; totally reflected ones back down.
    assert.equal(l.end.z > 0, !l.total);
  });
  assert.ok(water.caustics.every((c) => !c.virtual || c.shape !== "none"));
  // Parallel light at 30° from the normal crossing a flat interface
  // delivers cos 30° of its irradiance to every bin of a parallel receiver.
  const floor = spatialRays(
    { a: 0, b: 0 },
    {
      interaction: "refract",
      elevation: -60,
      receiver: { plane: "z", at: -1, c1: 0.1, c2: 0, size: 1, bins: 16 },
    },
  ).rays.receiver;
  const cos = Math.sqrt(3) / 2;
  assert.equal(floor.irradiance.length, 16);
  floor.irradiance.flat().forEach((e) => assert.ok(Math.abs(e - cos) < 1e-12));
  assert.ok(Math.abs(floor.emitted - 9 * cos) < 1e-12);
  assert.ok(
    Math.abs(
      floor.received +
        floor.outside +
        floor.away +
        floor.total +
        floor.edge -
        floor.emitted,
    ) < 1e-12,
  );
  const [corner] = floor.corners;
  assert.ok(Math.hypot(corner.x + 0.4, corner.y + 0.5, corner.z + 1) < 1e-15);
  // Refined over finer bins, the beam still lands uniformly, and the cells
  // split reach the page; an unrefined receiver sends no count.
  assert.equal("split" in floor, false);
  const refined = spatialRays(
    { a: 0, b: 0 },
    {
      interaction: "refract",
      elevation: -60,
      receiver: {
        plane: "z",
        at: -1,
        c1: 0.1,
        c2: 0,
        size: 1,
        bins: 960,
        refine: 2,
      },
    },
  ).rays.receiver;
  assert.equal(refined.irradiance.length, 960);
  assert.ok(refined.split > 0 && !refined.exhausted);
  refined.irradiance.flat().forEach((e) => assert.ok(Math.abs(e - cos) < 1e-9));
  assert.match(
    spatialRays({}, { receiver: { plane: "z", size: 1, bins: 16, refine: 4 } })
      .error,
    /0–3 refinement levels/,
  );
  assert.match(
    spatialRays({}, { interaction: "absorb" }).error,
    /reflect or refract/,
  );
  assert.match(
    spatialRays({}, { interaction: "refract", n2: 0 }).error,
    /refractive indices/,
  );
  assert.match(
    spatialRays({}, { receiver: { plane: "z", size: 1, bins: 4 } }).error,
    /bins/,
  );
}
{
  // The light probe: the paraboloid's reflected wavefront is stigmatic,
  // curving 1/|F − X| toward the focus F at every sample, and the plane
  // mirror's diverges from the virtual image of its lamp.
  assert.equal(spatialRays({}, {}).surfaceDiagnostics, undefined);
  const light = spatialRays(
    {},
    {},
    { lightDiagnostics: true },
  ).surfaceDiagnostics;
  assert.equal(light.kind, "wavefront");
  assert.equal(light.umbilics, 25 * 25);
  assert.equal(light.light.length, 2);
  light.points.forEach((row, i) =>
    row.forEach((p, j) => {
      const mu = 1 / Math.hypot(p.x, p.y, p.z - 1);
      for (const b of [0, 1]) {
        assert.ok(Math.abs(light.curvature[b][i][j] - mu) < 1e-12 * mu);
        const f = light.focal[b][i][j];
        assert.ok(Math.hypot(f.x, f.y, f.z - 1) < 1e-12);
      }
      assert.equal(light.light.state[i][j], 0);
      assert.deepEqual(light.light.incident[i][j], { x: 0, y: 0, z: -1 });
    }),
  );
  const image = spatialRays(
    { a: 0, b: 0 },
    { light: "point", source: { x: 0.2, y: -0.1, z: 1.5 } },
    { lightDiagnostics: true },
  ).surfaceDiagnostics;
  image.focal[1].flat().forEach((f) => {
    assert.ok(Math.hypot(f.x - 0.2, f.y + 0.1, f.z + 1.5) < 1e-12);
  });
  assert.ok(image.curvature[1].flat().every((mu) => mu < 0));
  // The mirror probe is the patch's own: z = k(x² + y²)/2 is umbilic at its
  // vertex, with |κ| = k = 0.5 there.
  const dish = spatialRays(
    {},
    {},
    { surfaceDiagnostics: true },
  ).surfaceDiagnostics;
  assert.equal(dish.kind, "patch");
  assert.equal(dish.light, undefined);
  for (const b of [0, 1])
    assert.ok(Math.abs(Math.abs(dish.curvature[b][12][12]) - 0.5) < 1e-12);
  assert.match(
    spatialRays({}, {}, { surfaceDiagnostics: true, lightDiagnostics: true })
      .error,
    /not both/,
  );
}
console.log(
  "WASM rays: paraboloid focus, plane mirror, Snell's window, receiver and its refinement, light and mirror probes, and validation passed",
);
// An implicit result arrives as its JSON beside its mesh arrays (see
// spatialResult); an error is JSON alone.
const implicitReply = (implicit) =>
  tangentGardenSpatial(
    JSON.stringify({
      format: "implicit",
      // The curve's fields are ignored for an implicit surface.
      samples: 0,
      lines: 0,
      implicit: {
        f: "x^2 + y^2 + z^2 - a",
        a: 1,
        level: 0,
        box: {
          xMin: -1.3,
          xMax: 1.3,
          yMin: -1.3,
          yMax: 1.3,
          zMin: -1.3,
          zMax: 1.3,
        },
        cells: 24,
        sections: {
          normal: { x: 0, y: 0, z: 1 },
          from: -0.5,
          to: 0.5,
          count: 3,
        },
        ...implicit,
      },
    }),
  );
const spatialImplicit = (implicit) => {
  const result = spatialResult(implicitReply(implicit));
  // A level set has no curve mesh.
  if (result.implicit) assert.equal(meshSize(result.mesh), 0);
  return result;
};
assert.equal(spatialImplicit({}).implicit.usesA, true);
assert.equal(spatialImplicit({ f: "atan(x)+y+z" }).implicit.usesA, false);
assert.equal(spatialImplicit({ f: "x^2+y^2+z^2-1+0*a" }).implicit.usesA, true);

{
  // The unit sphere: every vertex on it, its normal outward, one closed
  // piece of Euler characteristic 2, and circles of latitude.
  assert.equal(typeof implicitReply({}), "object");
  const ball = spatialImplicit({});
  const m = ball.implicit;
  assert.deepEqual(ball.base, []);
  assert.equal(ball.surface, undefined);
  assert.deepEqual(m.grid, [24, 24, 24]);
  assert.ok(m.triangles.length > 0 && m.triangles.length % 3 === 0);
  for (let k = 0; k < m.positions.length; k += 3) {
    const [x, y, z] = m.positions.slice(k, k + 3);
    assert.ok(Math.abs(x * x + y * y + z * z - 1) < 1e-12);
    assert.ok(
      Math.hypot(m.normals[k] - x, m.normals[k + 1] - y, m.normals[k + 2] - z) <
        1e-8,
    );
  }
  assert.deepEqual(m.components, [
    {
      triangles: m.triangles.length / 3,
      euler: 2,
      closed: true,
      orientable: true,
      crossings: 0,
    },
  ]);
  assert.equal(m.cut.length, 0);
  assert.equal(m.open.length, 0);
  // The typed arrays describe the mesh the JSON reports: every index names a
  // vertex, and V − E + F counted from them is Go's Euler characteristic.
  const vertices = m.positions.length / 3;
  assert.equal(m.normals.length, m.positions.length);
  assert.ok(m.triangles.every((v) => v >= 0 && v < vertices));
  const edges = new Set();
  for (let k = 0; k < m.triangles.length; k += 3)
    for (const [u, w] of [
      [0, 1],
      [1, 2],
      [2, 0],
    ]) {
      const [a, b] = [m.triangles[k + u], m.triangles[k + w]].sort(
        (p, q) => p - q,
      );
      edges.add(a * vertices + b);
    }
  assert.equal(vertices - edges.size + m.triangles.length / 3, 2);
  // Without refinement, the result says so.
  assert.deepEqual(ball.implicit.refinement, {
    levels: 0,
    reached: 0,
    bisected: 0,
    unresolved: 0,
    exhausted: false,
  });
  // Just past c = 1 the Cassini drops join by a waist no grid point meets:
  // the grid alone finds two pieces, and refinement one, closed.
  const thread = (refine) =>
    spatialImplicit({
      f: "((x - a)^2 + y^2 + z^2) * ((x + a)^2 + y^2 + z^2)",
      level: 1.01,
      box: {
        xMin: -1.75,
        xMax: 1.85,
        yMin: -1.18,
        yMax: 1.22,
        zMin: -1.19,
        zMax: 1.21,
      },
      cells: 20,
      refine,
    }).implicit;
  assert.equal(thread(0).components.length, 2);
  const joined = thread(3);
  assert.deepEqual(joined.components, [
    {
      triangles: joined.triangles.length / 3,
      euler: 2,
      closed: true,
      orientable: true,
      crossings: 0,
    },
  ]);
  assert.equal(joined.refinement.levels, 3);
  assert.ok(joined.refinement.bisected > 0 && !joined.refinement.exhausted);
  for (let k = 0; k < joined.positions.length; k += 3) {
    const [x, y, z] = joined.positions.slice(k, k + 3);
    const f = ((x - 1) ** 2 + y * y + z * z) * ((x + 1) ** 2 + y * y + z * z);
    assert.ok(Math.abs(f - 1.01) < 1e-12);
  }
  assert.match(spatialImplicit({ refine: 4 }).error, /0–3 refinement levels/);
  // A sphere crossed by a plane meets itself along the unit circle: its
  // crossing edges arrive typed, each sheet's own, an edge of two of its
  // triangles, their ends on the circle within the crossings' shift, each
  // with its twin on the other sheet at the same point, and each with its
  // own sheet's normal, radial on the sphere and along z on the plane.
  const crossed = spatialImplicit({
    f: "(x^2 + y^2 + z^2 - 1) * z",
    box: {
      xMin: -1.53,
      xMax: 1.47,
      yMin: -1.51,
      yMax: 1.49,
      zMin: -1.17,
      zMax: 1.23,
    },
  }).implicit;
  assert.ok(crossed.crossings.length > 0 && crossed.crossings.length % 2 === 0);
  assert.equal(crossed.cones, 0);
  assert.equal(crossed.crossingsUnresolved, 0);
  assert.equal(crossed.crossingsExhausted, false);
  assert.equal(crossed.components.length, 2);
  for (const c of crossed.components) {
    assert.equal(c.orientable, true);
    assert.equal(c.crossings, crossed.crossings.length / 4);
  }
  assert.deepEqual(crossed.components.map((c) => [c.closed, c.euler]).sort(), [
    [false, 1],
    [true, 2],
  ]);
  assert.equal(crossed.singular, 0);
  const sharing = new Map();
  for (let k = 0; k < crossed.triangles.length; k += 3)
    for (const [u, w] of [
      [0, 1],
      [1, 2],
      [2, 0],
    ]) {
      const [a, b] = [crossed.triangles[k + u], crossed.triangles[k + w]].sort(
        (p, q) => p - q,
      );
      sharing.set(`${a} ${b}`, (sharing.get(`${a} ${b}`) ?? 0) + 1);
    }
  for (let k = 0; k < crossed.crossings.length; k += 2) {
    const [a, b] = [crossed.crossings[k], crossed.crossings[k + 1]].sort(
      (p, q) => p - q,
    );
    assert.equal(sharing.get(`${a} ${b}`), 2);
    for (const v of [a, b]) {
      const [x, y, z] = crossed.positions.slice(3 * v, 3 * v + 3);
      assert.ok(Math.abs(z) < 1e-5 && Math.abs(Math.hypot(x, y) - 1) < 1e-5);
    }
  }
  const twin = new Map();
  for (let k = 0; k < crossed.twins.length; k += 2) {
    const [a, b] = [crossed.twins[k], crossed.twins[k + 1]];
    assert.deepEqual(
      [...crossed.positions.slice(3 * a, 3 * a + 3)],
      [...crossed.positions.slice(3 * b, 3 * b + 3)],
    );
    twin.set(a, b).set(b, a);
  }
  const sheets = new Set();
  for (const v of crossed.crossings) {
    assert.ok(twin.has(v), `crossing vertex ${v} has a twin`);
    const [x, y, z] = crossed.positions.slice(3 * v, 3 * v + 3);
    const [nx, ny, nz] = crossed.normals.slice(3 * v, 3 * v + 3);
    const radial = Math.abs(nx * x + ny * y + nz * z) / Math.hypot(x, y, z);
    const up = Math.abs(nz);
    assert.ok(Math.max(radial, up) > 1 - 1e-6, `normal at ${v}`);
    sheets.add(radial > up ? "sphere" : "plane");
  }
  assert.deepEqual([...sheets].sort(), ["plane", "sphere"]);
  assert.ok(crossed.onCrossing.length >= crossed.twins.length);
  // On a sphere of radius 2 the positions and unit normals differ, so each
  // array must arrive in its own place.
  const wide = spatialImplicit({
    a: 4,
    box: {
      xMin: -2.3,
      xMax: 2.3,
      yMin: -2.3,
      yMax: 2.3,
      zMin: -2.3,
      zMax: 2.3,
    },
  }).implicit;
  for (let k = 0; k < wide.positions.length; k += 3) {
    const [x, y, z] = wide.positions.slice(k, k + 3);
    assert.ok(Math.abs(Math.hypot(x, y, z) - 2) < 1e-12);
    assert.ok(
      Math.hypot(
        wide.normals[k] - x / 2,
        wide.normals[k + 1] - y / 2,
        wide.normals[k + 2] - z / 2,
      ) < 1e-8,
    );
  }
  // An open drop, cut by the box: cut edges pair real vertices.
  const drop = spatialImplicit({
    box: { xMin: -1.3, xMax: 1.3, yMin: -1.3, yMax: 1.3, zMin: 0.2, zMax: 1.3 },
  }).implicit;
  assert.ok(drop.cut.length > 0 && drop.cut.length % 2 === 0);
  assert.ok(drop.cut.every((v) => v >= 0 && v < drop.positions.length / 3));
  assert.equal(drop.open.length, 0);
  assert.equal(m.sections.length, 3);
  m.sections.forEach((s, k) => {
    assert.equal(s.offset, [-0.5, 0, 0.5][k]);
    assert.equal(s.paths.length, 1);
    assert.equal(s.paths[0].closed, true);
    s.paths[0].points.forEach((p) => {
      assert.equal(p.z, s.offset);
      assert.ok(
        Math.abs(Math.hypot(p.x, p.y) - Math.sqrt(1 - s.offset ** 2)) < 1e-12,
      );
    });
  });
  // A pole is counted and marked, never meshed.
  const pole = spatialImplicit({
    f: "1/(x - 0.0501)",
    cells: 10,
    box: { xMin: -1, xMax: 1, yMin: -1, yMax: 1, zMin: -1, zMax: 1 },
  }).implicit;
  assert.equal(pole.triangles.length, 0);
  assert.ok(pole.triangles instanceof Int32Array);
  assert.equal(pole.discontinuities, 441);
  pole.marks.forEach((p) => assert.ok(Math.abs(p.x - 0.0501) < 1e-12));
  assert.equal(typeof implicitReply({ f: "x + t" }), "string");
  assert.match(spatialImplicit({ f: "x + t" }).error, /cannot use t/);
  assert.match(spatialImplicit({ cells: 128 }).error, /262,144 cells/);
  assert.match(
    spatialImplicit({
      sections: { normal: { x: 0, y: 0, z: 0 }, from: 0, to: 0, count: 1 },
    }).error,
    /section normal/,
  );
}
console.log("WASM implicit: sphere, sections, pole and validation passed");

// Curved solids use the same real WASM bridge, without polyhedral counts.
for (const object of ["ball", "tube"]) {
  const request = { ...hyper, object, radius: 2, tube: 0.6, curves: 5 };
  const compute = (change = {}) =>
    hyperResult(
      tangentGardenTesseract(JSON.stringify({ ...request, ...change })),
    );
  const support = object === "ball" ? 2 : 0.6;
  const result = compute({ slice: support * 0.6 });
  assert.equal(result.object, object);
  assert.equal(result.operation, "section");
  assert.equal(result.sections[0].dimension, 3);
  assert.ok(Math.abs(result.sections[0].radius - support * 0.8) < 1e-12);
  assert.equal(result.sections[0].vertices, undefined);
  assert.equal(
    compute({ slice: support }).sections[0].kind,
    object === "ball" ? "point" : "core-circle",
  );
  assert.equal(compute({ slice: 1.025 * support }).sections[0].kind, "empty");
  assert.ok(compute({ mode: "perspective" }).error);
  assert.ok(compute({ angles: [0, 0, 0, 0.1, 0, 0] }).error);
  const largest = {
    ...request,
    object: "tube",
    count: 16,
    curves: 16,
    samples: 127,
    spread: 0,
  };
  const start = performance.now();
  const json = tangentGardenTesseract(JSON.stringify(largest));
  const parsed = hyperResult(json);
  assert.equal(parsed.emittedPoints, 65536);
  assert.equal(parsed.evaluations, 65024);
  console.log(
    `Curved WASM ${object}: largest tube ${(performance.now() - start).toFixed(1)} ms including JSON parse, ${replyBytes(json)} bytes sent, ${instance.exports.mem.buffer.byteLength} bytes WASM linear-memory high-water`,
  );
}
console.log("Curved sections WASM contract passed");

// Localized lift: observe actual clipped and connected geometry through WASM.
{
  const request = {
    object: "lift",
    mode: "reference",
    samples: 256,
    lift: {
      center: [0, 0, 0],
      support: 2,
      height: 0.32,
      angle: Math.PI / 4,
      from: [-5, 0, 0],
      to: [5, 0, 0],
      radiusFrom: 0.05,
      radiusTo: 2.5,
    },
  };
  const compute = (q) => hyperResult(tangentGardenTesseract(JSON.stringify(q)));
  const sliced = compute(request);
  assert.equal(sliced.object, "lift");
  assert.equal(sliced.lift.thickness, 0.02);
  assert.ok(Math.abs(sliced.lift.missingRadius - Math.sqrt(3)) < 1e-12);
  const paths = sliced.paths.filter(
    (p) => p.source === "lift/thread/2" && !p.guide,
  );
  assert.equal(paths.length, 2);
  assert.equal(paths[0].role, "reference");
  assert.ok(Math.abs(paths[0].points.at(-1)[0] + Math.sqrt(3)) < 1e-12);
  assert.ok(Math.abs(paths[1].points[0][0] - Math.sqrt(3)) < 1e-12);
  const liftedRequest = { ...request, mode: "lifted" };
  const start = performance.now();
  const json = tangentGardenTesseract(JSON.stringify(liftedRequest));
  const full = hyperResult(json);
  assert.equal(full.paths.filter((p) => !p.guide).length, 6);
  for (const p of full.paths.filter((p) => !p.guide))
    for (let i = 0; i < p.points.length; i++) {
      const v = p.fourPoints[i],
        s2 = (v[0] ** 2 + v[1] ** 2 + v[2] ** 2) / 4;
      assert.ok(Math.abs(v[3] - (s2 < 1 ? 0.32 * (1 - s2) ** 2 : 0)) < 1e-12);
      assert.ok(
        Math.abs(p.points[i][0] - (v[0] - v[3]) / Math.sqrt(2)) < 1e-12,
      );
    }
  assert.ok(full.emittedPoints < 2500);
  assert.ok(full.evaluations < 2700);
  assert.equal(
    compute({ ...request, lift: { ...request.lift, height: 0.02 } }).lift
      .missingRadius,
    0,
  );
  assert.match(
    compute({ ...request, lift: { ...request.lift, support: 0 } }).error,
    /support radius/,
  );
  const seam = compute({
    ...request,
    lift: {
      ...request.lift,
      center: [-1.75, 0, 0.5],
      support: 3.5 / Math.sqrt(0.75),
    },
  });
  const contacts = seam.paths.filter(
    (p) => p.source === "lift/circle" && !p.guide,
  );
  assert.equal(contacts.length, 1);
  assert.deepEqual(contacts[0].parameters, [0, 0]);
  assert.deepEqual(contacts[0].points, [
    [1.75, 0, 0.5],
    [1.75, 0, 0.5],
  ]);
  assert.equal(seam.lift.visibleIntervals, 6);
  const wrapped = compute({
    ...request,
    lift: { ...request.lift, center: [-1.75, 0, 0.5], support: 1 },
  });
  assert.equal(
    wrapped.paths.filter((p) => p.source === "lift/circle" && !p.guide).length,
    2,
  );
  assert.equal(wrapped.lift.visibleIntervals, 9);
  console.log(
    `Localized lift WASM: ${full.paths.length} paths, ${full.emittedPoints} points, ${full.evaluations} evaluations; ${(performance.now() - start).toFixed(1)} ms including parse; ${replyBytes(json)} bytes sent; ${instance.exports.mem.buffer.byteLength} bytes linear-memory high-water`,
  );
}

// Complete route classification is independent of displayed sampling/reveal.
{
  const request = {
    object: "bypass",
    mode: "shadow",
    samples: 256,
    bypass: {
      inner: 1,
      outer: 2,
      extent: 0.15,
      outside: [3, 0, 0],
      height: 1.2,
      position: 0.5,
      obstacle: "embedded",
      w1: -0.5,
      w2: 1.25,
    },
  };
  const compute = (q) => hyperResult(tangentGardenTesseract(JSON.stringify(q)));
  const full = compute(request);
  assert.equal(full.bypass.state, "clear");
  assert.equal(full.bypass.clearance, 1);
  assert.equal(full.bypass.distance, 1.75);
  assert.equal(full.bypass.shadowDistance, 0);
  const route = full.paths.find((p) => p.source === "bypass/route");
  assert.deepEqual(route.fourPoints, [
    [3, 0, 0, 0],
    [3, 0, 0, 1.2],
    [0, 0, 0, 1.2],
    [0, 0, 0, 0],
  ]);
  assert.deepEqual(route.parameters, [0, 1 / 3, 2 / 3, 1]);
  for (const [height, state] of [
    [0, "crossing"],
    [0.1, "crossing"],
    [0.15, "contact"],
  ]) {
    const r = compute({
      ...request,
      samples: 8,
      bypass: { ...request.bypass, height, position: 0 },
    });
    assert.equal(r.bypass.state, state);
    assert.equal(r.bypass.clearance, 0);
    assert.ok(Math.abs(r.bypass.hits[0].from - 4 / 9) < 1e-12);
    assert.ok(Math.abs(r.bypass.hits[0].to - 5 / 9) < 1e-12);
  }
  for (const position of [0, 1 / 3, 0.5, 2 / 3, 1]) {
    const a = compute({ ...request, bypass: { ...request.bypass, position } });
    const b = compute({
      ...request,
      mode: "diagram",
      bypass: { ...request.bypass, position },
    });
    assert.deepEqual(a.bypass, b.bypass);
    const moving = a.markers.find((m) => m.role === "moving");
    assert.deepEqual(moving.fourPoint, a.bypass.current);
    assert.deepEqual(moving.point, a.bypass.current.slice(0, 3));
    const traveled = a.paths.find((p) => p.role === "route-traveled");
    assert.deepEqual(traveled.fourPoints.at(-1), moving.fourPoint);
  }
  for (const height of [0, 1.2, 4, 20]) {
    const r = compute({
      ...request,
      bypass: { ...request.bypass, obstacle: "radial", height },
    });
    assert.equal(r.bypass.state, "crossing");
    assert.equal(r.bypass.clearance, 0);
    assert.ok(r.emittedPoints < 2000 && r.evaluations < 2500);
    for (const p of r.paths.filter((p) => p.role === "collision"))
      for (const v of p.fourPoints)
        assert.ok(
          Math.hypot(...v) >= 1 - 1e-10 && Math.hypot(...v) <= 2 + 1e-10,
        );
  }
  for (const position of [0, 1 / 3, 0.5, 2 / 3, 1]) {
    const paired = compute({
      ...request,
      mode: "paired",
      bypass: { ...request.bypass, position },
    });
    const shadow = compute({
      ...request,
      bypass: { ...request.bypass, position },
    });
    const diagram = compute({
      ...request,
      mode: "diagram",
      bypass: { ...request.bypass, position },
    });
    assert.deepEqual(paired.companion, diagram);
    assert.deepEqual(paired.paths, shadow.paths);
    assert.deepEqual(paired.bypass, paired.companion.bypass);
    assert.equal(
      paired.emittedPoints,
      shadow.emittedPoints + diagram.emittedPoints,
    );
    assert.equal(paired.evaluations, shadow.evaluations + diagram.evaluations);
    assert.ok(paired.emittedPoints < 4000 && paired.evaluations < 5000);
  }
  assert.match(
    compute({ ...request, bypass: { ...request.bypass, height: 21 } }).error,
    /Route height/,
  );
  const start = performance.now();
  const json = tangentGardenTesseract(
    JSON.stringify({
      ...request,
      bypass: {
        ...request.bypass,
        obstacle: "radial",
        height: 20,
        w1: -20,
        w2: 20,
      },
    }),
  );
  const max = hyperResult(json);
  console.log(
    `Shell bypass WASM: ${max.paths.length} paths, ${max.emittedPoints} points, ${max.evaluations} evaluations; ${(performance.now() - start).toFixed(1)} ms including parse; ${replyBytes(json)} bytes sent; ${instance.exports.mem.buffer.byteLength} bytes linear-memory high-water`,
  );
}

// Spherical weave: Clifford tori and Hopf fibers through the real bridge.
{
  const request = {
    object: "weave",
    mode: "stereo",
    angles: [0, 0, 0, 0, 0, 0],
    count: 3,
    curves: 4,
    samples: 64,
    clip: 4,
    weave: {
      family: "fibers",
      alpha: Math.PI / 4,
      spread: Math.PI / 2,
      alphaFrom: Math.PI / 4,
      alphaTo: Math.PI / 4,
    },
  };
  const compute = (change = {}, weave = {}) =>
    hyperResult(
      tangentGardenTesseract(
        JSON.stringify({
          ...request,
          ...change,
          weave: { ...request.weave, ...weave },
        }),
      ),
    );
  const result = compute();
  assert.equal(result.object, "weave");
  assert.equal(result.radius, 4);
  assert.deepEqual(
    result.sections.map((s) => [s.id, s.kind, s.dimension]),
    [
      ["weave/latitude/0", "circle", 1],
      ["weave/latitude/1", "torus", 2],
      ["weave/latitude/2", "circle", 1],
    ],
  );
  assert.equal(result.weave.family, "fibers");
  assert.equal(result.weave.collapsed, 2);
  assert.equal(result.weave.sources, 6);
  assert.ok(Math.abs(result.weave.window - 15 / 17) < 1e-15);
  const hopf = ([x, y, z, w]) => [
    2 * (x * z + y * w),
    2 * (y * z - x * w),
    x * x + y * y - z * z - w * w,
  ];
  for (const path of result.paths.filter((p) => p.role === "fiber")) {
    assert.equal(path.sectionId, "weave/latitude/1");
    const base = hopf(path.fourPoints[0]);
    for (const [i, q] of path.fourPoints.entries()) {
      assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-14);
      hopf(q).forEach((h, c) => assert.ok(Math.abs(h - base[c]) < 1e-14));
      const [x, y, z] = path.points[i];
      assert.ok(Math.abs(x * (1 - q[3]) - q[0]) < 1e-14);
      assert.ok(Math.abs(y * (1 - q[3]) - q[1]) < 1e-14);
      assert.ok(Math.abs(z * (1 - q[3]) - q[2]) < 1e-14);
    }
  }
  // The zw circle crosses the pole: one open segment with ends on the window.
  const pole = result.paths.find(
    (p) => p.sectionId === "weave/latitude/2" && !p.guide,
  );
  assert.equal(pole.role, "collapsed");
  for (const end of [pole.points[0], pole.points.at(-1)])
    assert.ok(Math.abs(Math.hypot(...end) - 4) < 1e-12);
  assert.equal(result.clipped, 1);
  assert.equal(result.paths.filter((p) => p.role === "window").length, 3);
  assert.equal(
    compute({}, { family: "tori" }).paths.filter((p) => p.role === "fixed-u")
      .length,
    4,
  );
  assert.match(compute({}, { alpha: 1 }).error, /Central latitude α/);
  assert.match(compute({}, { alphaTo: -1 }).error, /Latitude end/);
  assert.match(compute({ clip: 13 }).error, /window radius/);
  const largest = {
    ...request,
    count: 9,
    curves: 13,
    samples: 256,
    clip: 12,
    weave: { ...request.weave, family: "tori", spread: 1.2 },
  };
  const start = performance.now();
  const json = tangentGardenTesseract(JSON.stringify(largest));
  const max = hyperResult(json);
  // Every one of the 234 source circles is complete: the true maximum.
  assert.equal(max.weave.completeCircles, 234);
  assert.equal(max.emittedPoints, 237 * 257);
  console.log(
    `Spherical weave WASM: ${max.paths.length} paths, ${max.emittedPoints} points, ${max.evaluations} evaluations; ${(performance.now() - start).toFixed(1)} ms including parse; ${replyBytes(json)} bytes sent; ${instance.exports.mem.buffer.byteLength} bytes linear-memory high-water`,
  );
}

// Base sphere and fibers: the bouquet and its base-sphere companion, both
// with their lifted arrays restored, through the real bridge.
{
  const request = {
    object: "weave",
    mode: "paired",
    angles: [0, 0.2, 0.15, 0.3, 0.2, 0.1],
    curves: 12,
    samples: 64,
    clip: 3,
    weave: {
      family: "fibers",
      alpha: 0.5,
      spread: 0,
      alphaFrom: 0.5,
      alphaTo: 0.5,
      selected: 2,
      trace: 0.3,
    },
  };
  const result = hyperResult(tangentGardenTesseract(JSON.stringify(request)));
  const base = result.companion;
  assert.equal(result.operation, "paired");
  assert.equal(base.operation, "base");
  assert.deepEqual(base.weave.correspondence, result.weave.correspondence);
  assert.equal(result.weave.correspondence.movingSample, -1);
  const hopf = ([x, y, z, w]) => [
    2 * (x * z + y * w),
    2 * (y * z - x * w),
    x * x + y * y - z * z - w * w,
  ];
  // Every marker's representative maps to its own base point, and the
  // latitude lies on S².
  assert.equal(base.markers.length, 13);
  for (const m of base.markers)
    hopf(m.fourPoint).forEach((h, c) =>
      assert.ok(Math.abs(h - m.point[c]) < 1e-15),
    );
  const curve = base.paths.find((p) => p.role === "base-curve");
  assert.equal(curve.points.length, 65);
  for (const p of curve.points)
    assert.ok(Math.abs(Math.hypot(...p) - 1) < 1e-15);
  assert.equal(
    result.paths.filter((p) => p.role === "fiber" || p.role === "moving")
      .length,
    13,
  );
  assert.equal(
    hyperResult(
      tangentGardenTesseract(
        JSON.stringify({
          ...request,
          weave: { ...request.weave, selected: 12 },
        }),
      ),
    ).field,
    "weave.selected",
  );
  const largest = {
    ...request,
    curves: 64,
    samples: 256,
    angles: [0, 0, 0, 0, 0, 0],
    clip: 12,
  };
  const start = performance.now();
  const json = tangentGardenTesseract(JSON.stringify(largest));
  const max = hyperResult(json);
  assert.equal(max.weave.completeCircles, 65);
  assert.equal(max.emittedPoints, 65 * 257 + 3 * 257 + 257 + 3 * 257 + 65);
  console.log(
    `Base sphere and fibers WASM: ${max.emittedPoints} points, ${max.evaluations} evaluations; ${(performance.now() - start).toFixed(1)} ms including parse; ${replyBytes(json)} bytes sent`,
  );
}

// The square-root journey: three views' paths, parameters and 4D sources
// travel in the typed buffer; the JSON keeps identities and diagnostics.
{
  const request = {
    object: "root",
    mode: "paired",
    samples: 4096,
    angles: [0, 0, -1, 0, 0, 0.6],
    root: { radius: 4, sheet: "plus", from: 0, to: 4 * Math.PI, trace: 0.37 },
  };
  const times = [];
  let reply, result;
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    reply = tangentGardenTesseract(JSON.stringify(request));
    result = hyperResult(reply);
    times.push(performance.now() - start);
  }
  assert.notEqual(typeof reply, "string");
  assert.ok(
    Buffer.byteLength(reply.json) < 20000,
    "bulk arrays leave the JSON",
  );
  const lifted = result.paths.filter((p) => !p.guide);
  assert.equal(lifted.length, 4);
  for (const p of lifted)
    for (const [x, y, u, v] of p.fourPoints)
      assert.ok(Math.hypot(u * u - v * v - x, 2 * u * v - y) < 1e-13 * 4);
  const counted = [result, result.companion].reduce(
    (n, r) =>
      n + r.markers.length + r.paths.reduce((m, p) => m + p.points.length, 0),
    0,
  );
  assert.equal(result.emittedPoints, counted);
  assert.ok(counted <= (9 * 4096) / 2 + 64);
  // The atlas reserves the points Go counts before drawing (engine4.Plan):
  // the drawn result's, as plain JSON; a refusal names its field, and other
  // objects have no plan.
  const plan = (q) => JSON.parse(tangentGardenTesseractPlan(JSON.stringify(q)));
  assert.deepEqual(plan(request), { points: result.emittedPoints });
  assert.deepEqual(plan({ ...request, samples: 63 }), {
    error: "use 64–4,096 parameter intervals",
    field: "samples",
  });
  assert.equal(plan({ ...request, object: "weave" }).field, "object");
  times.sort((a, b) => a - b);
  console.log(
    `Square-root journey WASM at 4,096 intervals: ${result.emittedPoints} points in three views; median ${times[2].toFixed(1)} ms including parse; ${replyBytes(reply)} bytes sent`,
  );
}

// The largest translated journey: a circle that just misses the branch
// point, refined near it, with the other sheet's loop as a guide. Every
// 4D source, guides included, travels in the typed buffer and keeps
// w² = z, and the refined count stays within the point budget.
{
  const request = {
    object: "root",
    mode: "paired",
    samples: 4096,
    angles: [0, 0, -1, 0, 0.8, 0.6],
    root: {
      radius: 4,
      offset: 1.05,
      direction: 0,
      sheet: "plus",
      from: 0,
      to: 4 * Math.PI,
      trace: 0.3,
    },
  };
  const times = [];
  let reply, result;
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    reply = tangentGardenTesseract(JSON.stringify(request));
    result = hyperResult(reply);
    times.push(performance.now() - start);
  }
  assert.notEqual(typeof reply, "string");
  assert.ok(
    Buffer.byteLength(reply.json) < 20000,
    "bulk arrays leave the JSON",
  );
  const sources = result.paths.filter((p) => p.fourPoints?.length);
  assert.deepEqual(
    sources.filter((p) => p.guide).map((p) => p.source),
    ["root/lifted/other-sheet"],
  );
  for (const p of sources)
    for (const [x, y, u, v] of p.fourPoints)
      assert.ok(Math.hypot(u * u - v * v - x, 2 * u * v - y) < 1e-13 * 8.2);
  const counted = [result, result.companion].reduce(
    (n, r) =>
      n + r.markers.length + r.paths.reduce((m, p) => m + p.points.length, 0),
    0,
  );
  assert.equal(result.emittedPoints, counted);
  assert.ok(result.root.refined > 4096 && counted <= 65536);
  times.sort((a, b) => a - b);
  console.log(
    `Translated square-root journey WASM, offset 1.05 at 4,096 intervals: ${result.root.refined} refined intervals, ${result.emittedPoints} points in three views; median ${times[2].toFixed(1)} ms including parse; ${replyBytes(reply)} bytes sent`,
  );
}

// The largest higher roots: sixth roots of a circle that just misses or
// just encloses the branch point, refined near it, with the other five
// sheets' loops as guides when it misses. Every 4D source travels in the
// typed buffer and keeps w⁶ = z, and the count stays within the budget.
for (const offset of [1.05, 0.95]) {
  const request = {
    object: "root",
    mode: "paired",
    samples: 4096,
    angles: [0, 0, -1, 0, 0.8, 0.6],
    root: {
      radius: 4,
      offset,
      direction: 0,
      degree: 6,
      sheet: "plus",
      branch: 5,
      from: 0,
      to: 12 * Math.PI,
      trace: 0.3,
    },
  };
  const times = [];
  let reply, result;
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    reply = tangentGardenTesseract(JSON.stringify(request));
    result = hyperResult(reply);
    times.push(performance.now() - start);
  }
  assert.notEqual(typeof reply, "string");
  assert.ok(
    Buffer.byteLength(reply.json) < 20000,
    "bulk arrays leave the JSON",
  );
  assert.equal(result.root.degree, 6);
  const sources = result.paths.filter((p) => p.fourPoints?.length);
  assert.deepEqual(
    sources.filter((p) => p.guide).map((p) => p.source),
    offset > 1
      ? [1, 2, 3, 4, 5].map((m) => `root/lifted/other-sheet/${m}`)
      : [],
  );
  assert.deepEqual(
    sources.filter((p) => p.role === "circuit").map((p) => p.source),
    [1, 2, 3, 4, 5, 6].map((c) => `root/lifted/circuit/${c}`),
  );
  for (const p of sources)
    for (const [x, y, u, v] of p.fourPoints) {
      // w⁶ = z, as (w²)³ by hand.
      const [a, b] = [u * u - v * v, 2 * u * v];
      const [c, d] = [a * a - b * b, 2 * a * b];
      assert.ok(Math.hypot(c * a - d * b - x, c * b + d * a - y) < 1e-13 * 8.2);
    }
  const counted = [result, result.companion].reduce(
    (n, r) =>
      n + r.markers.length + r.paths.reduce((m, p) => m + p.points.length, 0),
    0,
  );
  assert.equal(result.emittedPoints, counted);
  assert.ok(result.root.refined > 4096 && counted <= 65536);
  times.sort((a, b) => a - b);
  console.log(
    `Sixth-root journey WASM, offset ${offset} at 4,096 intervals: ${result.root.refined} refined intervals, ${result.emittedPoints} points in three views; median ${times[2].toFixed(1)} ms including parse; ${replyBytes(reply)} bytes sent`,
  );
}

// The self-dual 24-cell: its vertex arrays travel in the typed buffer and
// its incidence as small index lists.
{
  const request = {
    object: "cell24",
    mode: "orthographic",
    angles: [0.3, 0.2, 0.1, 0.7, 0.5, 0.3],
    cell24: { selected: 0, view: "cell" },
  };
  const start = performance.now();
  const raw = tangentGardenTesseract(JSON.stringify(request));
  assert.equal(
    typeof raw,
    "object",
    "24-cell vertices must use typed transport",
  );
  for (const key of ["source", "rotated", "points"])
    for (const layer of ["primal", "dual"])
      assert.equal(
        JSON.parse(raw.json).polytope[layer][key],
        null,
        `${layer}.${key} must be lifted`,
      );
  const r = lifted(raw);
  assert.equal(r.object, "cell24");
  assert.equal(r.radius, Math.SQRT2);
  const { primal, dual } = r.polytope;
  assert.deepEqual(
    [primal.source.length, primal.edges.length, primal.faces, primal.cells],
    [24, 96, 96, 24],
  );
  assert.deepEqual(
    [dual.source.length, dual.edges.length, dual.faces, dual.cells],
    [24, 96, 96, 24],
  );
  // Primal cell 0 lies on d₀·x = 1, with d₀ = e_x, its center.
  assert.deepEqual(dual.source[0], [1, 0, 0, 0]);
  assert.deepEqual(primal.source[0], [1, 1, 0, 0]);
  for (const v of r.polytope.cellVertices) assert.equal(primal.source[v][0], 1);
  for (let i = 0; i < 6; i += 2) {
    const [a, b] = [
      primal.points[r.polytope.cellVertices[i]],
      primal.points[r.polytope.cellVertices[i + 1]],
    ];
    for (let j = 0; j < 3; j++)
      assert.ok(Math.abs((a[j] + b[j]) / 2 - dual.points[0][j]) < 1e-12);
  }
  assert.equal(r.polytope.neighbors.length, 8);
  assert.equal(r.polytope.cellEdges.length, 12);
  assert.equal(
    hyperResult(
      tangentGardenTesseract(
        JSON.stringify({ ...request, cell24: { selected: 24, view: "cell" } }),
      ),
    ).field,
    "cell24.selected",
  );
  console.log(
    `24-cell WASM: ${r.emittedPoints} vertex shadows; ${(performance.now() - start).toFixed(1)} ms including parse; ${replyBytes(raw)} bytes sent`,
  );

  // The perspective shadow uses the same transport. Source and rotated
  // coordinates are unchanged; only the drawn points are projected.
  const d = 2.05;
  const praw = tangentGardenTesseract(
    JSON.stringify({ ...request, mode: "perspective", distance: d }),
  );
  assert.equal(typeof praw, "object", "perspective must use typed transport");
  for (const key of ["source", "rotated", "points"])
    for (const layer of ["primal", "dual"])
      assert.equal(JSON.parse(praw.json).polytope[layer][key], null);
  const p = lifted(praw);
  assert.equal(p.operation, "perspective");
  assert.ok(
    Math.abs(p.radius - (Math.SQRT2 * d) / Math.sqrt(d * d - 2)) < 1e-15,
  );
  for (const layer of ["primal", "dual"])
    p.polytope[layer].rotated.forEach((v, i) => {
      assert.deepEqual(
        p.polytope[layer].source[i],
        r.polytope[layer].source[i],
      );
      assert.deepEqual(v, r.polytope[layer].rotated[i]);
      for (let j = 0; j < 3; j++)
        assert.ok(
          Math.abs(p.polytope[layer].points[i][j] - (d * v[j]) / (d - v[3])) <
            1e-12,
        );
    });
  assert.deepEqual(p.polytope.cellVertices, r.polytope.cellVertices);
  assert.equal(
    hyperResult(
      tangentGardenTesseract(
        JSON.stringify({ ...request, mode: "perspective", distance: 2 }),
      ),
    ).field,
    "distance",
  );
}

// Both genuine section families use the same lifted-array transport.
{
  const q = {
    object: "cell24",
    mode: "section",
    angles: [0, 0, 0, 0, 0, 0],
    cell24: { selected: 2, view: "crystal" },
    slice: 0,
    count: 1,
    spread: 0,
  };
  const raw = tangentGardenTesseract(JSON.stringify(q));
  assert.equal(typeof raw, "object");
  const json = JSON.parse(raw.json);
  for (const s of json.polytope.sections) {
    assert.equal(s.points, null, "section xyz must be lifted");
    assert.equal(s.fourPoints, null, "section 4D coordinates must be lifted");
  }
  const r = lifted(raw);
  assert.deepEqual(
    r.sections.map((s) => [s.dimension, s.vertices, s.edges, s.faces]),
    [
      [3, 12, 24, 14],
      [3, 14, 24, 12],
    ],
  );
  for (const s of r.polytope.sections) {
    assert.equal(s.points.length, s.origins.length);
    assert.equal(s.points.length, s.vertexCells.length);
    assert.ok(s.vertexCells.every((c) => c.length > 0));
    for (const v of s.fourPoints) assert.equal(v[3], 0);
  }
  const max = { ...q, angles: [0.3, 0.2, 0.1, 0.7, 0.5, 0.3], count: 25 };
  const start = performance.now(),
    largest = tangentGardenTesseract(JSON.stringify(max));
  const family = lifted(largest);
  assert.equal(family.sections.length, 50);
  assert.equal(family.emittedPoints, 1600);
  assert.equal(family.evaluations, 48 + 2 * 25 * (96 + 24 * 12));
  const empty = hyperResult(
    tangentGardenTesseract(JSON.stringify({ ...q, slice: Math.SQRT2 + 0.01 })),
  );
  assert.ok(empty.sections.every((s) => s.dimension === -1));
  assert.ok(
    empty.polytope.sections.every(
      (s) =>
        s.points.length === 0 && s.edges.length === 0 && s.facets.length === 0,
    ),
  );
  for (const [key, value] of [
    ["count", 26],
    ["spread", 2.9],
    ["slice", 2.9],
  ])
    assert.equal(
      hyperResult(
        tangentGardenTesseract(JSON.stringify({ ...q, [key]: value })),
      ).field,
      key,
    );
  console.log(
    `24-cell maximum sections WASM: ${family.emittedPoints} vertices; ${(performance.now() - start).toFixed(1)} ms including parse and contract checks; ${replyBytes(largest)} bytes sent`,
  );
}

// The tesseract and its polar 16-cell use the same lifted transport: one
// cube, its center (a 16-cell vertex) and the six cubes beside it.
{
  const request = {
    object: "cell16",
    mode: "orthographic",
    angles: [0.3, 0.2, 0.1, 0.7, 0.5, 0.3],
    cell16: { selected: 0, view: "cell" },
  };
  const start = performance.now();
  const raw = tangentGardenTesseract(JSON.stringify(request));
  assert.equal(typeof raw, "object", "pair vertices must use typed transport");
  const r = lifted(raw);
  // Arrays of at least 32 floats are lifted; the 16-cell's 8 shadow
  // points (24 floats) are below the lift's minimum and stay in the JSON.
  for (const key of ["source", "rotated", "points"])
    for (const layer of ["primal", "dual"]) {
      const floats =
        r.polytope[layer][key].length * r.polytope[layer][key][0].length;
      assert.equal(
        JSON.parse(raw.json).polytope[layer][key] === null,
        floats >= 32,
        `${layer}.${key} lifted only at 32 floats or more`,
      );
    }
  assert.equal(r.object, "cell16");
  assert.equal(r.radius, 2);
  const { primal, dual } = r.polytope;
  assert.deepEqual(
    [primal.source.length, primal.edges.length, primal.faces, primal.cells],
    [16, 32, 24, 8],
  );
  assert.deepEqual(
    [dual.source.length, dual.edges.length, dual.faces, dual.cells],
    [8, 24, 32, 16],
  );
  // Cube 0 lies on x = 1; its center is the 16-cell vertex e_x.
  assert.deepEqual(dual.source[0], [1, 0, 0, 0]);
  assert.deepEqual(primal.source[0], [1, 1, 1, 1]);
  assert.equal(r.polytope.cellVertices.length, 8);
  for (const v of r.polytope.cellVertices) assert.equal(primal.source[v][0], 1);
  for (let i = 0; i < 8; i += 2) {
    const [a, b] = [
      primal.points[r.polytope.cellVertices[i]],
      primal.points[r.polytope.cellVertices[i + 1]],
    ];
    for (let j = 0; j < 3; j++)
      assert.ok(Math.abs((a[j] + b[j]) / 2 - dual.points[0][j]) < 1e-12);
  }
  assert.equal(r.polytope.neighbors.length, 6);
  assert.ok(r.polytope.sharedFaces.every((f) => f.length === 4));
  assert.equal(r.polytope.cellEdges.length, 12);
  assert.equal(
    hyperResult(
      tangentGardenTesseract(
        JSON.stringify({ ...request, cell16: { selected: 8, view: "cell" } }),
      ),
    ).field,
    "cell16.selected",
  );
  console.log(
    `Tesseract and 16-cell WASM: ${r.emittedPoints} vertex shadows; ${(performance.now() - start).toFixed(1)} ms including parse; ${replyBytes(raw)} bytes sent`,
  );

  const d = 2.05;
  const p = lifted(
    tangentGardenTesseract(
      JSON.stringify({ ...request, mode: "perspective", distance: d }),
    ),
  );
  assert.ok(Math.abs(p.radius - (2 * d) / Math.sqrt(d * d - 4)) < 1e-12);
  for (const layer of ["primal", "dual"])
    p.polytope[layer].rotated.forEach((v, i) => {
      assert.deepEqual(v, r.polytope[layer].rotated[i]);
      for (let j = 0; j < 3; j++)
        assert.ok(
          Math.abs(p.polytope[layer].points[i][j] - (d * v[j]) / (d - v[3])) <
            1e-12 * Math.max(1, Math.abs(p.polytope[layer].points[i][j])),
        );
    });

  const q = {
    ...request,
    mode: "section",
    angles: [0, 0, 0, 0, 0, 0],
    slice: 0,
    count: 1,
    spread: 0,
  };
  const sraw = tangentGardenTesseract(JSON.stringify(q));
  // The cube's 8 four-dimensional points (32 floats) are lifted; smaller
  // arrays stay in the JSON.
  const [cube] = JSON.parse(sraw.json).polytope.sections;
  assert.equal(cube.fourPoints, null, "section 4D coordinates must be lifted");
  // The cube [−1, 1]³ and the octahedron |x| + |y| + |z| ≤ 1.
  assert.deepEqual(
    lifted(sraw).sections.map((s) => [
      s.dimension,
      s.vertices,
      s.edges,
      s.faces,
    ]),
    [
      [3, 8, 12, 6],
      [3, 6, 12, 8],
    ],
  );
  const family = lifted(
    tangentGardenTesseract(
      JSON.stringify({ ...q, angles: request.angles, count: 25, spread: 4 }),
    ),
  );
  assert.equal(family.sections.length, 50);
  assert.equal(family.evaluations, 24 + 25 * (32 + 8 * 12 + 24 + 16 * 6));
  for (const [key, value] of [
    ["count", 26],
    ["spread", 4.1],
    ["slice", 4.1],
  ])
    assert.equal(
      hyperResult(
        tangentGardenTesseract(JSON.stringify({ ...q, [key]: value })),
      ).field,
      key,
    );
}

// Curves that smooth themselves: a user loop's request keeps the 8 KiB
// ceiling unless it carries an outline, which may hold 4,096 points within
// 256 KiB (#410). Its loops travel lifted, with its admission in the JSON.
{
  const shorten = globalThis.tangentGardenShorten;
  const outline = Array.from({ length: 4096 }, (_, i) => {
    const u = (2 * Math.PI * i) / 4096;
    return { x: 2 * Math.cos(u), y: Math.sin(u) };
  });
  const big = JSON.stringify({
    loop: { loop: { points: outline }, horizon: 0.5 },
    times: [0],
  });
  assert.ok(big.length > 8192 && big.length <= 262144);
  const reply = lifted(shorten(big));
  assert.equal(reply.admission.source, "outline");
  assert.equal(reply.admission.solver, "bgn");
  assert.equal(reply.contours[0].x.length, reply.admission.nodes);
  // Terms padded past 8 KiB are refused; so is anything past 256 KiB.
  const terms = JSON.stringify({
    loop: {
      loop: { terms: [{ frequency: 1, radius: 1, phase: 0 }] },
      horizon: 0.5,
    },
    times: [0],
  });
  assert.equal(lifted(shorten(terms)).admission.solver, "arc");
  const padded = terms.replace("{", "{" + " ".repeat(8192));
  assert.match(JSON.parse(shorten(padded)).error, /too large/);
  const huge = big.replace("{", "{" + " ".repeat(262144));
  assert.match(JSON.parse(shorten(huge)).error, /too large/);
}

// A zoetrope's strip travels lifted: one figure-eight period in pictures,
// closing in the study's arithmetic, its first the starting state under the
// transform the strip declares; a refusal names the drum's field, and a
// motion that does not return has a reason and no drum.
{
  const tb = globalThis.tangentGardenThreeBody;
  const eight = JSON.parse(tb('{"corpus":true}')).cases[0];
  const drum = {
    start: 0,
    count: 16,
    radius: 90,
    tileHeight: 52,
    gap: 4,
    slit: 3,
    slitHeight: 40,
    wall: 2,
    distance: 350,
    height: 145,
    upright: true,
    body: 7.5,
    line: 1.2,
    margin: 1.5,
    light: 3,
  };
  const history = {
    bodies: eight.bodies,
    duration: eight.duration,
    samples: 2,
  };
  const ask = (q) =>
    hyperResult(
      globalThis.tangentGardenZoetrope(
        JSON.stringify({ history, period: eight.period, drum, ...q }),
      ),
    );
  const { loop, build } = ask({});
  assert.equal(loop.eligible, true);
  assert.ok(loop.position < 2e-9 && loop.velocity < 2e-9);
  const strip = build.strip;
  assert.equal(strip.places.length, 16);
  assert.equal(strip.ids[15], "picture/16");
  eight.bodies.forEach(({ position: p }, i) => {
    const x = -(p.y - strip.center.y) * strip.scale * strip.style.stretch,
      y = (p.x - strip.center.x) * strip.scale + strip.tileHeight / 2;
    assert.ok(
      Math.hypot(strip.places[0][i].x - x, strip.places[0][i].y - y) < 1e-9,
    );
  });
  assert.equal(strip.paths[2].length, 240);
  assert.equal(build.view.table.length, 8 * build.view.columns);
  assert.equal(ask({ drum: { ...drum, slit: 60 } }).field, "drum.slit");
  assert.equal(ask({ drum: { ...drum, count: 4.5 } }).field, "drum.count");
  const short = ask({ history: { ...history, duration: 9 } });
  assert.match(short.loop.reason, /before one period/);
  assert.equal(short.build, undefined);
}
// Three bodies in space: a spatial history travels lifted, its paths as
// Vec3 arrays. The corpus's embedded figure-eight is the planar case at
// z = 0, and its history the planar history bit for bit in WASM, the
// study's arithmetic; a z refusal names its field.
{
  const tb = globalThis.tangentGardenThreeBody;
  const cases = JSON.parse(tb('{"spatialCorpus":true}')).cases;
  assert.deepEqual(
    cases.map((c) => c.name),
    [
      "inclined-triple",
      "twisted-eight",
      "spatial-pythagorean",
      "woven-shell",
      "polar-shell",
      "earth-moon-sun",
      "figure-eight-in-plane",
    ],
  );
  const eight = JSON.parse(tb('{"corpus":true}')).cases[0];
  assert.equal(eight.name, "figure-eight");
  const embedded = cases.at(-1);
  assert.equal(embedded.embedded, true);
  assert.equal(embedded.planar, "figure-eight");
  assert.equal(embedded.duration, eight.duration);
  assert.deepEqual(
    embedded.bodies,
    eight.bodies.map((b) => ({
      mass: b.mass,
      position: { ...b.position, z: 0 },
      velocity: { ...b.velocity, z: 0 },
    })),
  );
  const request = { bodies: eight.bodies, duration: 10, samples: 500 };
  const planarReply = lifted(tb(JSON.stringify({ request })));
  const spatialReply = lifted(
    tb(
      JSON.stringify({
        spatial: { ...request, bodies: embedded.bodies },
      }),
    ),
  );
  assert.equal(spatialReply.available, planarReply.available);
  assert.equal(spatialReply.attempts, planarReply.attempts);
  for (let i = 0; i < 3; i++)
    for (let k = 0; k < planarReply.available; k++) {
      const s = spatialReply.paths[i].positions[k];
      const p = planarReply.paths[i].positions[k];
      assert.ok(
        s.x === p.x && s.y === p.y && s.z === 0,
        `body ${i} sample ${k}`,
      );
    }
  assert.equal(spatialReply.diagnostics.thickness, 0);
  assert.equal(
    spatialReply.diagnostics.energyError,
    planarReply.diagnostics.energyError,
  );
  const triple = cases[0];
  const reply = tb(
    JSON.stringify({
      spatial: { bodies: triple.bodies, duration: 100, samples: 20000 },
    }),
  );
  const history = lifted(reply);
  assert.equal(history.terminal.reason, "end");
  assert.equal(history.paths[2].positions.length, 20000);
  assert.ok(history.diagnostics.thickness > 0.3);
  // The arrays leave the JSON: it stays small beside 20,000 Vec3 samples.
  assert.ok(
    Buffer.byteLength(reply.json) < 300000,
    `${Buffer.byteLength(reply.json)} bytes of JSON`,
  );
  const refused = JSON.parse(
    tb(
      JSON.stringify({
        spatial: {
          bodies: triple.bodies.map((b, i) =>
            i === 1 ? { ...b, position: { ...b.position, z: 101 } } : b,
          ),
          duration: 10,
          samples: 10,
        },
      }),
    ),
  );
  assert.equal(refused.field, "bodies.1.position.z");
}

// A long history over several calls: begun, advanced with its progress and
// finished, its kept steps lifted whole. However it is sliced it is the one
// history, which starts as the sampled one does.
{
  const tb = globalThis.tangentGardenThreeBody;
  const json = (q) => JSON.parse(tb(JSON.stringify(q)));
  assert.match(json({ advance: 10 }).error, /no three-body history/);
  assert.match(json({ finish: true }).error, /no three-body history/);
  const eight = json({ corpus: true }).cases[0];
  const request = { bodies: eight.bodies, duration: 150, samples: 20000 };
  const follow = (asked, steps) => {
    assert.deepEqual(json({ ...asked, follow: true }), {
      done: false,
      fraction: 0,
      attempts: 0,
    });
    assert.match(json({ finish: true }).error, /still being followed/);
    let progress,
      last = 0;
    do {
      progress = json({ advance: steps });
      assert.ok(progress.fraction >= last && progress.fraction <= 1);
      last = progress.fraction;
    } while (!progress.done);
    assert.equal(last, 1);
    return tb('{"finish":true}');
  };
  const reply = follow({ request }, 1000);
  assert.ok(Buffer.byteLength(reply.json) < 5000);
  const history = lifted(reply);
  assert.equal(history.terminal.reason, "end");
  assert.equal(history.final.time, 150);
  assert.equal(history.kept.length, 13 * history.available);
  assert.equal(history.times.length + history.paths.length, 0);
  assert.deepEqual(lifted(follow({ request }, 37777)), history);
  const start = eight.bodies.flatMap((b) => [b.position.x, b.position.y]);
  assert.deepEqual(Array.from(history.kept.slice(0, 7)), [0, ...start]);
  const twin = {
    body: 0,
    kind: "velocity",
    axis: "x",
    size: 0,
    conserve: true,
  };
  const pair = lifted(follow({ request, twin }, 5000));
  assert.equal(pair.comparison.largest, 0);
  assert.equal(pair.comparison.end, 150);
  assert.deepEqual(pair.reference.kept, pair.twin.kept);
  const spatial = {
    ...request,
    bodies: json({ spatialCorpus: true }).cases.at(-1).bodies,
  };
  const inSpace = lifted(follow({ spatial }, 5000));
  assert.equal(inSpace.attempts, history.attempts);
  assert.equal(inSpace.kept.length, 19 * inSpace.available);
  // A request refused leaves nothing to advance.
  const refused = json({
    request: { ...request, duration: 1e5 },
    follow: true,
  });
  assert.equal(refused.field, "duration");
  assert.match(json({ advance: 10 }).error, /no three-body history/);
}

// Printing a history: its bodies' paths travel lifted, each point the
// history's state at its time (a sample's bit for bit, raised to z = λt in
// a braid), and go to the path solid unchanged as a polyline source with
// the history's record; a plan past the terminal names its end.
{
  const tb = globalThis.tangentGardenThreeBody;
  const eight = JSON.parse(tb('{"corpus":true}')).cases[0];
  const request = {
    bodies: eight.bodies,
    duration: eight.duration,
    samples: 20000,
  };
  const history = lifted(tb(JSON.stringify({ request })));
  const plan = {
    start: 0,
    end: eight.period,
    lift: 0.4,
    tolerance: 0.02 / 116,
  };
  const reply = tb(JSON.stringify({ request, paths: plan }));
  const paths = lifted(reply);
  assert.ok(
    Buffer.byteLength(reply.json) < 20000,
    `${Buffer.byteLength(reply.json)} bytes of JSON`,
  );
  assert.equal(paths.bodies.length, 3);
  const step = eight.duration / 19999;
  for (const b of paths.bodies) {
    assert.equal(b.points.length, b.times.length);
    assert.equal(b.times[0], 0);
    assert.equal(b.times.at(-1), eight.period);
    for (let k = 0; k < b.times.length; k++) {
      const t = b.times[k];
      assert.equal(b.points[k][2], 0.4 * t);
      const j = Math.round(t / step);
      if (history.times[j] === t) {
        const r = history.paths[b.body].positions[j];
        assert.ok(
          b.points[k][0] === r.x && b.points[k][1] === r.y,
          `body ${b.body} at sample ${j}`,
        );
      }
    }
    assert.ok(b.error > 0 && b.error <= paths.tolerance);
  }
  const solid = globalThis.tangentGardenPathSolid(
    JSON.stringify({
      version: 1,
      sources: [
        {
          kind: "polyline",
          polylines: paths.bodies.map((b) => ({
            id: `body/${b.body + 1}`,
            label: `Body ${b.body + 1}`,
            closed: false,
            points: b.points,
            error: b.error,
          })),
          provenance: { kind: "three-body-print", interval: [0, eight.period] },
        },
      ],
      policy: "auto",
      size: 120,
      diameter: 4,
      clearance: 1,
      tolerance: 0.02,
      base: { thickness: 3, sink: 1, margin: 4 },
      // physical.DefaultProfiles()[0]'s values, without their citations.
      profile: {
        version: 1,
        id: "bambu-x1c-0.4",
        name: "Bambu Lab X1-Carbon, 0.4 mm nozzle, 0.20 mm Standard",
        envelope: [256, 256, 250],
        nozzle: 0.4,
        extrusionWidth: 0.42,
        layerHeight: 0.2,
        firstLayer: 0.2,
        xyDetail: 0.84,
        xyGap: 0.4,
        zDetail: 0.2,
        calibrated: false,
        wall: 2,
        strut: 2,
        floor: 1.2,
        gap: 1,
      },
    }),
  );
  assert.equal(typeof solid, "object", solid);
  const report = JSON.parse(solid.json);
  assert.equal(
    report.validated,
    true,
    JSON.stringify(report.checks.filter((c) => c.status !== "pass")),
  );
  assert.deepEqual(
    report.members.map((m) => m.id),
    ["body/1", "body/2", "body/3"],
  );
  assert.equal(report.settings.sources[0].provenance.kind, "three-body-print");
  const past = JSON.parse(
    tb(
      JSON.stringify({
        request: { ...request, duration: 5 },
        paths: { ...plan, end: 6 },
      }),
    ),
  );
  assert.equal(past.field, "plan.end");
  const triple = JSON.parse(tb('{"spatialCorpus":true}')).cases[0];
  const spatial = lifted(
    tb(
      JSON.stringify({
        spatial: { bodies: triple.bodies, duration: 100, samples: 20000 },
        paths: { start: 0, end: 7, tolerance: 1e-4 },
      }),
    ),
  );
  assert.deepEqual(spatial.bodies[2].points[0], [
    triple.bodies[2].position.x,
    triple.bodies[2].position.y,
    triple.bodies[2].position.z,
  ]);
}

// Printing separately through the bridge (#639, #682): the aggregate file
// and each piece's own file, the latter one after another on the reply's
// buffer at the lengths the report gives (separate.pieces[k].bytes), as
// the worker splits them. Each range is exactly one archive, read here
// independently of Go: its one build item is the piece the aggregate
// places k-th, with the same parts, meshes, unit, settings and assembly
// record, raised to the bed alike. The files' bytes are pinned, so a
// change to how the bridge moves them cannot change a saved file. Without
// separate printing the span is empty; a refused fit names its field; a
// disk too wide to share the bed leaves the aggregate empty and every
// piece its own file.
{
  const { createHash } = await import("node:crypto");
  const { inflateRawSync } = await import("node:zlib");
  const sha = (b) => createHash("sha256").update(b).digest("hex").slice(0, 16);
  const unzip = (data) => {
    const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const end = b.length - 22;
    assert.equal(b.readUInt32LE(end), 0x06054b50, "one archive, ending here");
    assert.equal(b.readUInt32LE(0), 0x04034b50, "one archive, starting here");
    const out = new Map();
    let at = b.readUInt32LE(end + 16);
    for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
      const size = b.readUInt32LE(at + 20);
      const n = b.readUInt16LE(at + 28);
      const local = b.readUInt32LE(at + 42);
      const start =
        local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
      const raw = b.subarray(start, start + size);
      out.set(
        b.toString("utf8", at + 46, at + 46 + n),
        b.readUInt16LE(at + 10) === 8 ? inflateRawSync(raw) : raw,
      );
      at += 46 + n + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    }
    return out;
  };
  const text = (s) =>
    s
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
  // The model's unit, records, objects (name, mesh text, components) and
  // build items.
  const model = (data) => {
    const xml = unzip(data).get("3D/3dmodel.model").toString("utf8");
    const meta = (name) =>
      xml.match(new RegExp(`<metadata name="${name}">([^<]*)<`))?.[1];
    const objects = new Map(
      [
        ...xml.matchAll(
          /<object id="(\d+)" type="model" name="([^"]*)">(.*?)<\/object>/g,
        ),
      ].map((m) => [m[1], { name: text(m[2]), body: m[3] }]),
    );
    // An object's meshes, through its components.
    const meshes = (id) => {
      const o = objects.get(id);
      const parts = [...o.body.matchAll(/<component objectid="(\d+)"\/>/g)];
      return parts.length
        ? parts.map((c) => ({
            name: objects.get(c[1]).name,
            mesh: objects.get(c[1]).body,
          }))
        : [{ name: o.name, mesh: o.body }];
    };
    return {
      unit: xml.match(/<model unit="([^"]+)"/)[1],
      settings: text(meta("tg:settings")),
      assembly: meta("tg:assembly") && JSON.parse(text(meta("tg:assembly"))),
      items: [
        ...xml.matchAll(/<item objectid="(\d+)" transform="([^"]+)"\/>/g),
      ].map((m) => ({
        name: objects.get(m[1]).name,
        parts: meshes(m[1]),
        transform: m[2].split(" ").map(Number),
      })),
    };
  };
  const tb = globalThis.tangentGardenThreeBody;
  const lagrange = JSON.parse(tb('{"corpus":true}')).cases.find(
    (c) => c.name === "lagrange-routh",
  );
  const paths = lifted(
    tb(
      JSON.stringify({
        request: {
          bodies: lagrange.bodies,
          duration: lagrange.duration,
          samples: 20000,
        },
        paths: {
          start: 0,
          end: 12.9,
          lift: 0.3,
          tolerance: 0.02 / 116,
          bodies: [0, 1, 2],
        },
      }),
    ),
  );
  const request = (size, separate) => ({
    version: 1,
    sources: [
      {
        kind: "polyline",
        polylines: paths.bodies.map((b) => ({
          id: `body/${b.body + 1}`,
          label: `Body ${b.body + 1}`,
          closed: false,
          points: b.points,
          error: b.error,
        })),
      },
    ],
    policy: "auto",
    size,
    diameter: 4,
    clearance: 1,
    tolerance: 0.02,
    base: { thickness: 3, sink: 1, margin: 4 },
    profile: defaultPathPhysical("polyline").profile,
    ...(separate && { separate }),
  });
  const solid = (q) => globalThis.tangentGardenPathSolid(JSON.stringify(q));
  // The worker's split: each piece's bytes in turn.
  const split = (raw, report) => {
    let at = 0;
    const out = report.separate.pieces.map((p) => {
      const view = raw.pieces.subarray(at, at + p.bytes);
      at += p.bytes;
      return view;
    });
    assert.equal(at, raw.pieces.byteLength);
    return out;
  };
  const fit = { fit: 0.15, end: 0.2 };
  const raw = solid(request(120, fit));
  assert.equal(typeof raw, "object", raw);
  const report = JSON.parse(raw.json);
  assert.equal(report.validated, true);
  // Every view on one buffer, the pieces after the aggregate.
  const buffer = raw.vertices.buffer;
  for (const k of ["triangles", "parts", "package", "pieces"])
    assert.equal(raw[k].buffer, buffer, k);
  assert.equal(
    raw.pieces.byteOffset,
    raw.package.byteOffset + raw.package.byteLength,
  );
  assert.equal(
    raw.pieces.byteOffset + raw.pieces.byteLength,
    buffer.byteLength,
  );
  const pieces = split(raw, report);
  assert.deepEqual(
    report.separate.pieces.map((p) => p.name),
    ["Body 1", "Body 2", "Body 3", "Disk"],
  );
  assert.equal(
    report.stats.packageBytes,
    raw.package.byteLength + raw.pieces.byteLength,
  );
  const all = model(raw.package);
  assert.deepEqual(
    all.items.map((i) => i.name),
    ["Body 1", "Body 2", "Body 3", "Disk"],
  );
  pieces.forEach((bytes, k) => {
    const one = model(bytes);
    assert.equal(one.unit, "millimeter");
    assert.equal(one.settings, all.settings);
    assert.equal(one.assembly.kind, "separate-pieces");
    assert.equal(one.items.length, 1);
    const [item] = one.items;
    assert.equal(item.name, all.items[k].name);
    // The same parts and meshes, in the assembled frame; only where the
    // build item puts them on the bed differs, never the height.
    assert.deepEqual(item.parts, all.items[k].parts);
    assert.deepEqual(item.transform.slice(0, 9), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    assert.equal(item.transform[11], all.items[k].transform[11]);
  });
  const fingerprints = [raw.package, ...pieces].map(sha);
  assert.deepEqual(fingerprints, [
    "2fa97e90a81e69b2",
    "f7fbb5d818c15759",
    "e5d9fa9284e48a72",
    "e455089684c589e0",
    "7a062b242869d999",
  ]);
  // Again from the same settings: the same bytes.
  const again = solid(request(120, fit));
  assert.deepEqual(
    [again.package, ...split(again, JSON.parse(again.json))].map(sha),
    fingerprints,
  );
  // Joined, the pieces' span is empty.
  const joined = solid(request(120));
  assert.equal(JSON.parse(joined.json).separate, undefined);
  assert.equal(joined.pieces.byteLength, 0);
  assert.equal(
    joined.package.byteOffset + joined.package.byteLength,
    joined.vertices.buffer.byteLength,
  );
  const one = model(joined.package);
  assert.equal(one.items.length, 1);
  assert.equal(one.assembly, undefined);
  // A fit past 0.5 mm is refused under its field.
  const refused = JSON.parse(solid(request(120, { fit: 0.6, end: 0.2 })));
  assert.equal(refused.field, "separate.fit");
  // Too wide to share the bed: no aggregate, each piece its own file.
  const wide = solid(request(240, fit));
  const wideReport = JSON.parse(wide.json);
  assert.equal(wideReport.separate.together, false);
  assert.equal(wide.package.byteLength, 0);
  const alone = split(wide, wideReport);
  assert.equal(alone.length, 4);
  alone.forEach((bytes, k) =>
    assert.equal(
      model(bytes).items[0].name,
      wideReport.separate.pieces[k].name,
    ),
  );
}

// The surface catalog's prints, as the workshop asks for them from each
// preset's own settings: every one validates, its bases are parts of the
// object, and its package's bits are pinned here, in WebAssembly as the
// browser runs it. The helicoid-catenoid family's sinh and cosh go through
// math.Exp, whose amd64 path depends on FMA, so they are pinned only here;
// physical/surface_test.go pins fixtures that avoid it on every
// architecture. A change that moves any of them changes saved files.
{
  const { createHash } = await import("node:crypto");
  const catalog = spatialPresets.filter((p) => p.surfacePhysical);
  assert.equal(catalog.length, 8);
  const got = [];
  for (const p of catalog) {
    const q = surfaceRequest(studySurface(p.config), p.name, p.surfacePhysical);
    const start = performance.now();
    const raw = globalThis.tangentGardenSurfaceSolid(JSON.stringify(q));
    assert.equal(typeof raw, "object", raw);
    const report = JSON.parse(raw.json);
    assert.equal(
      report.validated,
      true,
      `${p.name}: ${JSON.stringify(report.checks.filter((c) => c.status !== "pass"))}`,
    );
    assert.equal(report.bases.length > 0, !!p.surfacePhysical.base, p.name);
    assert.equal(raw.parts.length, raw.triangles.length / 3);
    got.push(
      createHash("sha256").update(raw.package).digest("hex").slice(0, 16),
    );
    console.log(
      `Surface catalog WASM: ${p.name}, ${report.stats.triangles} triangles, ${(performance.now() - start).toFixed(0)} ms`,
    );
  }
  assert.deepEqual(
    got,
    [
      "79b785e8afcf3cbf",
      "8bf0291f0930d361",
      "9aff180c2e575b33",
      "f4c9a953848c2279",
      "565b021b29778d77",
      "30579403d7302ae4",
      "f35eaa532fe2fb73",
      "d0bd599f1ed1d2e7",
    ],
    "surface catalog package fingerprints",
  );
}

// A finite Menger generation's print (#565): the request the workshop
// opens with prepares a validated solid with one generation tag per
// triangle and the construction's counts, and a generation past the
// ceiling is refused by name before anything is built.
{
  const q = recursiveRequest(3, defaultRecursivePhysical(3));
  const start = performance.now();
  const raw = globalThis.tangentGardenRecursiveSolid(JSON.stringify(q));
  assert.equal(typeof raw, "object", raw);
  const report = JSON.parse(raw.json);
  assert.equal(report.validated, true, JSON.stringify(report.checks));
  const n = q.source.depth;
  assert.equal(report.construction.cells, 20 ** n);
  assert.equal(report.construction.squares, 2 * 20 ** n + 4 * 8 ** n);
  assert.equal(raw.parts.length, raw.triangles.length / 3);
  const tags = new Map();
  for (const t of raw.parts) tags.set(t, (tags.get(t) ?? 0) + 1);
  assert.equal(tags.get(0), 2 * 6 * 8 ** n);
  for (let g = 1; g <= n; g++)
    assert.equal(tags.get(g), 2 * 24 * 20 ** (g - 1) * 8 ** (n - g));
  assert.ok(tags.get(n + 1) > 0, "the base's triangles");
  assert.equal(report.orientation.unrested, 0);
  console.log(
    `Recursive solid WASM: generation ${n}, ${report.stats.triangles} triangles, ${(performance.now() - start).toFixed(0)} ms`,
  );
  const deep = JSON.parse(
    globalThis.tangentGardenRecursiveSolid(
      JSON.stringify({ ...q, source: { ...q.source, depth: 5 } }),
    ),
  );
  assert.equal(deep.field, "source.depth");
}

// The oloid's print (#733): the workshop's opening request and one piece
// prepare validated prints whose assembled mesh, as the bridge hands it over,
// has the two circles' reach in every direction to the tolerance, written out
// here from the circles; every triangle names its piece; the views share one
// buffer; and a refusal names its field.
{
  const source = { version: 1, radius: 1 };
  const reach = (n, r) =>
    r *
    Math.max(
      -n[0] / 2 + Math.hypot(n[0], n[1]),
      n[0] / 2 + Math.hypot(n[0], n[2]),
    );
  for (const strategy of ["halves", "whole"]) {
    const q = oloidPrintRequest(source, { ...defaultOloidPhysical, strategy });
    const start = performance.now();
    const raw = globalThis.tangentGardenOloidSolid(JSON.stringify(q));
    assert.equal(typeof raw, "object", raw);
    const report = JSON.parse(raw.json);
    assert.equal(report.validated, true, JSON.stringify(report.checks));
    const { together } = raw;
    for (const m of [raw, together]) {
      assert.ok(m.vertices instanceof Float64Array);
      assert.equal(m.parts.length, m.triangles.length / 3);
      assert.equal(m.vertices.buffer, raw.vertices.buffer);
      for (const i of m.triangles)
        assert.ok(i >= 0 && i < m.vertices.length / 3);
    }
    for (let k = 0; k < 500; k++) {
      const z = 1 - (2 * k + 1) / 500,
        a = k * Math.PI * (3 - Math.sqrt(5)),
        s = Math.sqrt(1 - z * z);
      const n = [s * Math.cos(a), s * Math.sin(a), z];
      let h = -Infinity;
      for (let i = 0; i < together.vertices.length; i += 3)
        h = Math.max(
          h,
          n[0] * together.vertices[i] +
            n[1] * together.vertices[i + 1] +
            n[2] * together.vertices[i + 2],
        );
      const short = reach(n, q.radius) - h;
      assert.ok(short > -1e-9 && short <= q.tolerance, `${strategy}: ${short}`);
    }
    assert.deepEqual(
      [...new Set(raw.parts)].sort(),
      strategy === "halves" ? [0, 1, 2] : [0, 3],
    );
    // The package is a zip.
    assert.deepEqual([...raw.package.slice(0, 4)], [0x50, 0x4b, 3, 4]);
    console.log(
      `Oloid print WASM: ${strategy}, ${report.stats.triangles} triangles, ${(performance.now() - start).toFixed(0)} ms`,
    );
  }
  const q = oloidPrintRequest(source, defaultOloidPhysical);
  for (const [change, field] of [
    [{ radius: 0 }, "radius"],
    [{ tolerance: 1e-6 }, "tolerance"],
    [{ source: { version: 2, radius: 1 } }, "source.version"],
  ])
    assert.equal(
      JSON.parse(
        globalThis.tangentGardenOloidSolid(JSON.stringify({ ...q, ...change })),
      ).field,
      field,
    );
}

// The zoetrope's print (#736): the workshop's opening request prepares a
// validated drum, stand and tiles; every mesh names its triangles' pieces and,
// with the files and the traced view, shares one buffer; the drum is as wide
// as its dimensions make it, written out here; and a refusal names its field.
{
  const eight = JSON.parse(globalThis.tangentGardenThreeBody('{"corpus":true}'))
    .cases[0];
  const source = {
    history: { bodies: eight.bodies, duration: eight.duration, samples: 20000 },
    period: eight.period,
    drum: defaultZoetrope.drum,
  };
  const q = zoetropePrintRequest(source, defaultZoetropePhysical);
  const start = performance.now();
  const raw = globalThis.tangentGardenZoetropeSolid(JSON.stringify(q));
  assert.equal(typeof raw, "object", raw);
  const took = performance.now() - start;
  const report = JSON.parse(raw.json);
  assert.equal(report.validated, true, JSON.stringify(report.checks));
  const { buffer } = raw.assembled.vertices;
  for (const [m, parts] of [
    [raw.assembled, [0, 1, 2, 3]],
    [raw.unfolded, [2, 3]],
    [raw.plates[0], [2, 3]],
  ]) {
    assert.ok(m.vertices instanceof Float64Array);
    assert.equal(m.vertices.buffer, buffer);
    assert.equal(m.parts.length, m.triangles.length / 3);
    assert.deepEqual([...new Set(m.parts)].sort(), parts);
    for (const i of m.triangles) assert.ok(i >= 0 && i < m.vertices.length / 3);
  }
  let far = 0;
  for (let t = 0; t < raw.assembled.parts.length; t++)
    if (raw.assembled.parts[t] === 0)
      for (let j = 0; j < 3; j++) {
        const v = 3 * raw.assembled.triangles[3 * t + j];
        far = Math.max(
          far,
          Math.hypot(raw.assembled.vertices[v], raw.assembled.vertices[v + 1]),
        );
      }
  assert.ok(Math.abs(far - (90 / Math.cos(Math.PI / 16) + 3 + 2)) < 1e-9, far);
  assert.deepEqual(
    report.files.map((f) => f.id),
    ["drum", "stand", "tiles"],
  );
  raw.packages.forEach((p, k) => {
    assert.equal(p.buffer, buffer);
    assert.equal(p.length, report.files[k].bytes);
    assert.deepEqual([...p.slice(0, 4)], [0x50, 0x4b, 3, 4]);
  });
  assert.equal(raw.look.length, report.look.width * report.look.height);
  assert.deepEqual([...new Set(raw.look)].sort(), [0, 1, 3, 4]);
  for (const [change, field] of [
    [{ base: 5 }, "base"],
    [{ play: 0 }, "play"],
    [
      { source: { ...source, drum: { ...source.drum, slit: 60 } } },
      "source.drum.slit",
    ],
  ])
    assert.equal(
      JSON.parse(
        globalThis.tangentGardenZoetropeSolid(
          JSON.stringify({ ...q, ...change }),
        ),
      ).field,
      field,
    );
  console.log(
    `Zoetrope print WASM: ${report.stats.triangles} triangles, ${took.toFixed(0)} ms`,
  );
}

// The Menger study's drawing (#565): a generation's boundary as lattice
// vertices, two triangles per unit square, each triangle's exposing
// generation and kept cell. Checked against the digit rule, written here
// independently: a cell is kept when no ternary digit position holds two
// or more 1s among its coordinates.
{
  const keptByDigits = (x, y, z, n) => {
    for (let k = 0; k < n; k++) {
      const p = 3 ** k;
      const ones =
        (Math.floor(x / p) % 3 === 1) +
        (Math.floor(y / p) % 3 === 1) +
        (Math.floor(z / p) % 3 === 1);
      if (ones >= 2) return false;
    }
    return true;
  };
  for (const n of [0, 1, 2, 3]) {
    const start = performance.now();
    const raw = globalThis.tangentGardenRecursiveSurface(
      JSON.stringify({ family: "menger", depth: n }),
    );
    assert.equal(typeof raw, "object", raw);
    const r = JSON.parse(raw.json);
    const side = 3 ** n;
    assert.equal(r.version, "recursive3/1");
    assert.equal(r.side, side);
    assert.equal(r.admission.cells, 20 ** n);
    const squares = 2 * 20 ** n + 4 * 8 ** n;
    const genus = (21 * 20 ** n + 38 * 8 ** n - 59) / 133;
    assert.equal(r.admission.squares, squares);
    assert.equal(r.admission.genus, genus);
    const { lattice, triangles, exposed, cell } = raw.fields;
    assert.ok(lattice instanceof Int32Array && triangles instanceof Int32Array);
    assert.equal(lattice.length, 3 * (squares + 2 - 2 * genus));
    assert.equal(triangles.length, 6 * squares);
    assert.equal(exposed.length, 2 * squares);
    assert.equal(cell.length, 2 * squares);
    for (const v of lattice) assert.ok(v >= 0 && v <= side);
    const tags = new Map();
    for (let t = 0; t < exposed.length; t++) {
      tags.set(exposed[t], (tags.get(exposed[t]) ?? 0) + 1);
      const c = cell[t];
      const [cx, cy, cz] = [
        Math.floor(c / side / side),
        Math.floor(c / side) % side,
        c % side,
      ];
      assert.ok(keptByDigits(cx, cy, cz, n), `triangle ${t}'s cell is kept`);
      // Each corner is a corner of that cell.
      for (let j = 0; j < 3; j++) {
        const v = triangles[3 * t + j];
        for (const [k, o] of [cx, cy, cz].entries()) {
          const d = lattice[3 * v + k] - o;
          assert.ok(d === 0 || d === 1, `triangle ${t} lies on its cell`);
        }
      }
    }
    assert.equal(tags.get(0), 2 * 6 * 8 ** n);
    for (let g = 1; g <= n; g++)
      assert.equal(tags.get(g), 2 * 24 * 20 ** (g - 1) * 8 ** (n - g));
    console.log(
      `Recursive surface WASM: generation ${n}, ${exposed.length} triangles, ${(performance.now() - start).toFixed(0)} ms`,
    );
  }
  for (const [q, field] of [
    [{ family: "menger", depth: 5 }, "depth"],
    [{ family: "menger", depth: -1 }, "depth"],
    [{ family: "jerusalem", depth: 1 }, "family"],
  ])
    assert.equal(
      JSON.parse(globalThis.tangentGardenRecursiveSurface(JSON.stringify(q)))
        .field,
      field,
    );
}

// The 4D dual pairs' prints, as the workshops ask for them from each
// preset's study: a one-plane section through the section workshop's
// request, a shadow as a framework through the path workshop's, each from
// its own settings or the defaults. Every one validates, a framework's
// joints are its source's own and any made for printing are listed apart,
// and the packages' bits are pinned here, in WebAssembly as the browser
// runs it. A change that moves any of them changes saved files.
{
  const { createHash } = await import("node:crypto");
  const got = [];
  for (const [i, p] of tesseractPresets.entries()) {
    const study = tesseractStudyOf(i);
    const four = fourSource(study.config);
    if (!four) continue;
    const start = performance.now();
    let raw;
    if (four.kind === "section") {
      const q = sectionRequest(
        four.section,
        p.name,
        study.sectionPhysical ?? defaultSectionPhysical(),
      );
      assert.deepEqual(Object.keys(q.source.section).sort(), [
        "angles",
        four.section.object,
        "count",
        "mode",
        "object",
        "slice",
      ]);
      raw = globalThis.tangentGardenSectionSolid(JSON.stringify(q));
    } else {
      const settings = study.physical ?? defaultPathPhysical("framework");
      const framework = settings.framework ?? defaultFramework(four.shadow);
      const q = pathSolidRequest(frameworkPathSource(four.shadow, framework), {
        ...settings,
        framework,
      });
      raw = globalThis.tangentGardenPathSolid(JSON.stringify(q));
    }
    assert.equal(typeof raw, "object", raw);
    const report = JSON.parse(raw.json);
    assert.equal(
      report.validated,
      true,
      `${p.name}: ${JSON.stringify(report.checks.filter((c) => c.status !== "pass" && c.required))}`,
    );
    assert.equal(raw.parts.length, raw.triangles.length / 3);
    if (four.kind === "framework") {
      const f = report.framework;
      assert.ok(f.joints.length > 0, p.name);
      if (f.policy !== "join") assert.deepEqual(f.manufactured, [], p.name);
      assert.deepEqual(f.crossings, [], p.name);
    } else {
      assert.equal(
        report.section.vertices - report.section.edges + report.section.facets,
        2,
      );
    }
    got.push(
      `${p.name}: ${createHash("sha256").update(raw.package).digest("hex").slice(0, 16)}`,
    );
    console.log(
      `4D catalog WASM: ${p.name} (${four.kind}), ${report.stats.triangles} triangles, ${(performance.now() - start).toFixed(0)} ms`,
    );
  }
  assert.deepEqual(
    got,
    [
      "The heart of a cell: 89e5c73263f3e3b7",
      "A crystal and its companion: 0100f49b71d0fffb",
      "Into the crystal: abe01d5f7ad5d774",
      "A crystal meeting its own dual: 4c4325069de2ba3f",
      "Eight cubes, eight centers: 1f0cc83e0c951e97",
      "Cube within a cube, and its dual: 13c8e79cee0921d3",
      "A tesseract meeting its dual: 6a6919c61effcceb",
    ],
    "4D catalog package fingerprints",
  );
}

// Every union-field build fills sealed pockets smaller than one grid cell
// (physical.fillPockets), the 3D notebook's tubes as well as a
// framework's. Two 3D studies, as the workshop opens them, seal such
// pockets where their tubes overlap: they gain the note, and Wheels within
// wheels then fails only its self-clearance. A clean knot on the same path
// has none, and its file is unchanged. Their packages' bits are pinned.
{
  const { createHash } = await import("node:crypto");
  const got = [];
  for (const [name, failing, pockets] of [
    ["A coil hidden between samples", "gap,identity,mesh,self", 42],
    ["Wheels within wheels", "self", 7],
    ["Trefoil · (2, 3)", "", undefined],
  ]) {
    const p = spatialPresets.find((x) => x.name === name);
    const q = pathSolidRequest(
      spatialPathSource(p.config),
      defaultPathPhysical("spatial"),
    );
    const raw = globalThis.tangentGardenPathSolid(JSON.stringify(q));
    assert.equal(typeof raw, "object", raw);
    const report = JSON.parse(raw.json);
    assert.equal(report.validated, failing === "", name);
    assert.equal(
      report.checks
        .filter((c) => c.required && c.status !== "pass")
        .map((c) => c.id)
        .sort()
        .join(","),
      failing,
      name,
    );
    const note = report.checks.find((c) => c.id === "pockets");
    assert.equal(note?.value, pockets, name);
    if (note) assert.equal(note.status, "warn", name);
    got.push(
      `${name}: ${createHash("sha256").update(raw.package).digest("hex").slice(0, 16)}`,
    );
  }
  assert.deepEqual(
    got,
    [
      "A coil hidden between samples: 90b1a44c9b506d63",
      "Wheels within wheels: 0a05cfd395d26deb",
      "Trefoil · (2, 3): 3210bc899388cf23",
    ],
    "union-field pocket package fingerprints",
  );
}

// The catalog's printed flights (#794), each from its preset's own settings: replayed
// in WebAssembly as the browser runs it, validated, and their packages' bits pinned, so
// that a solver change that moves a saved flight says so. The same call answers what the
// workshop asks about them, and refuses under the control's path.
{
  const { createHash } = await import("node:crypto");
  const got = [];
  for (const name of ["Two Wings of Chaos", "One turn of a vortex"]) {
    const p = spatialPresets.find((x) => x.name === name);
    const q = pathSolidRequest(spatialPathSource(p.config), p.physical);
    const raw = globalThis.tangentGardenPathSolid(JSON.stringify(q));
    assert.equal(typeof raw, "object", raw);
    const report = JSON.parse(raw.json);
    assert.equal(report.validated, true, name);
    assert.equal(report.flights.length, p.config.field.seeds.length);
    assert.ok(report.flights.every((f) => f.final && f.solver < 1e-3));
    assert.deepEqual(report.stand.loose, []);
    const fit = JSON.parse(
      globalThis.tangentGardenPathSolid(JSON.stringify(q), "fit"),
    );
    assert.deepEqual(fit, {
      clear: true,
      run: p.config.field.max,
      whole: true,
      stop: p.config.field.max,
      remedies: [],
    });
    got.push(
      `${name}: ${createHash("sha256").update(raw.package).digest("hex").slice(0, 16)}`,
    );
  }
  assert.deepEqual(
    got,
    [
      "Two Wings of Chaos: 145fb9b8e9003658",
      "One turn of a vortex: dbcca3f85b235621",
    ],
    "printed flights' package fingerprints",
  );
  const twins = spatialPresets.find((x) => x.name === "Lorenz's two wings");
  const q = pathSolidRequest(
    spatialPathSource(twins.config),
    defaultFlightPhysical(flightRun(twins.config.field)),
  );
  const ask = (what, r = q) =>
    JSON.parse(globalThis.tangentGardenPathSolid(JSON.stringify(r), what));
  const start = performance.now();
  assert.deepEqual(
    ask("fit").remedies.map((r) => r.kind),
    ["start", "omit"],
  );
  const stretches = ask("stretches");
  assert.ok(stretches.length > 2 && stretches.length <= 5);
  assert.ok(ask("post").post === null || ask("post").post.member);
  const late = structuredClone(q);
  late.sources[0].flight.end = 31;
  assert.equal(ask("fit", late).field, "sources.0.flight.end");
  assert.match(ask("nonsense").error, /ask for/);
  console.log(
    `Printed flights WASM: fit, stretches and posts in ${(performance.now() - start).toFixed(0)} ms`,
  );
}

// The catalog's printed chase (#795), from its preset's own settings: eight paths, each
// a part of its own, joined where they end, standing on the four that start low, and the
// package's bits pinned. Kept apart to the same end, they fail, and the call offers to end
// sooner or to join them.
{
  const { createHash } = await import("node:crypto");
  const p = spatialPresets.find(
    (x) => x.name === "A whirlpool of eight pursuers",
  );
  const q = pathSolidRequest(spatialPathSource(p.config), p.physical);
  const start = performance.now();
  const raw = globalThis.tangentGardenPathSolid(JSON.stringify(q));
  assert.equal(typeof raw, "object", raw);
  const report = JSON.parse(raw.json);
  assert.equal(report.validated, true);
  assert.equal(report.chase.ending, "close");
  assert.equal(report.chase.final, true);
  assert.equal(report.chase.met[0].length, 8);
  assert.deepEqual(report.stand.loose, []);
  assert.deepEqual(
    report.members.map((m) => [m.id, m.component, m.closed]),
    Array.from({ length: 8 }, (_, i) => [`chase/${i + 1}`, i, false]),
  );
  assert.equal(
    createHash("sha256").update(raw.package).digest("hex").slice(0, 16),
    "87badf732da8ab17",
    "printed chase's package fingerprint",
  );
  const apart = structuredClone(q);
  apart.sources[0].chase.meet = "apart";
  const fit = JSON.parse(
    globalThis.tangentGardenPathSolid(JSON.stringify(apart), "fit"),
  );
  assert.equal(fit.clear, false);
  assert.deepEqual(
    fit.remedies.slice(0, 2).map((r) => [r.kind, r.meet]),
    [
      ["end", "apart"],
      ["join", "join"],
    ],
  );
  const late = structuredClone(q);
  late.sources[0].chase.end = 3.25;
  assert.equal(
    JSON.parse(globalThis.tangentGardenPathSolid(JSON.stringify(late), "fit"))
      .field,
    "sources.0.chase.end",
  );
  console.log(
    `Printed chase WASM: eight paths, and what settles them, in ${(performance.now() - start).toFixed(0)} ms`,
  );
}

// The catalog's printed engraving (#796), from its preset's own settings: every slot
// reported, six knots tied on a disk, and the package's bits pinned. A crowded family
// says what would keep it apart.
{
  const { createHash } = await import("node:crypto");
  const p = spatialPresets.find((x) => x.name === "A knot remembers");
  const family = familyEntry(p.config, p.family);
  const q = pathSolidRequest(family.source, p.physical);
  const start = performance.now();
  const raw = globalThis.tangentGardenPathSolid(JSON.stringify(q));
  assert.equal(typeof raw, "object", raw);
  const report = JSON.parse(raw.json);
  assert.equal(report.validated, true);
  assert.equal(report.family.slots.length, 16);
  assert.equal(report.members.length, 6);
  assert.deepEqual(
    report.family.neighbors.map((g) => g.linking),
    Array(5).fill(report.family.neighbors[0].linking),
  );
  assert.equal(Math.abs(report.family.neighbors[0].linking), 6);
  assert.equal(
    createHash("sha256").update(raw.package).digest("hex").slice(0, 16),
    "317558d68aa52c0b",
    "printed family's package fingerprint",
  );
  const all = JSON.parse(
    globalThis.tangentGardenPathSolid(
      JSON.stringify(pathSolidRequest(family.source, defaultFamilyPhysical())),
    ).json,
  );
  assert.deepEqual(
    all.family.remedies.map((m) => [m.kind, m.step, m.omit.length]),
    [["omit", 3, 10]],
  );
  console.log(
    `Printed family WASM: six of sixteen knots and all sixteen in ${(performance.now() - start).toFixed(0)} ms`,
  );
}

// The quaternion Julia slice bridge (engine4/quaternion): the shell arrives
// as an implicit surface's typed arrays, its sections lifted. For c = 0 the
// shell at level N is the sphere |q| = 1024^(2^−N), checked here from its
// formula; solved vertices lie on it, and refusals name their fields.
{
  const rhoOf = (q) => Math.pow(1024, 2 ** -q.level);
  const base = {
    c: [0, 0, 0, 0],
    angles: [0, 0, 0, 0, 0, 0],
    slice: 0.3,
    window: 2,
    cells: 24,
    cap: 64,
    level: 4,
    budget: 20_000_000,
    sections: 3,
    solve: 8,
  };
  const raw = globalThis.tangentGardenQuaternion(JSON.stringify(base));
  assert.equal(typeof raw, "object", raw);
  // Restored as the page restores it, from the reply's root: the 4D
  // result holds the slice under quaternion, its sections' points lifted.
  const r = lifted(raw).quaternion;
  assert.equal(r.slice.version, "quaternion/1");
  for (const s of r.spatial.implicit.sections)
    for (const path of s.paths)
      for (const p of path.points)
        assert.ok(
          Math.abs(
            Math.hypot(p.x, p.y, p.z) -
              Math.sqrt(rhoOf(base) ** 2 - base.slice ** 2),
          ) < 1e-6,
          `section point ${JSON.stringify(p)}`,
        );
  assert.ok(r.spatial.implicit.sections.some((s) => s.paths.length));
  const { positions, normals, triangles, cut, open } = raw.implicit;
  assert.ok(
    positions instanceof Float64Array && triangles instanceof Int32Array,
  );
  assert.ok(triangles.length > 0 && triangles.length % 3 === 0);
  assert.equal(normals.length, positions.length);
  assert.equal(cut.length + open.length, 0);
  const rho = rhoOf(base);
  const radius = Math.sqrt(rho * rho - base.slice * base.slice);
  for (let v = 0; v < positions.length; v += 3) {
    const d = Math.hypot(positions[v], positions[v + 1], positions[v + 2]);
    assert.ok(Math.abs(d - radius) < 1e-6, `vertex ${v / 3} at ${d}`);
  }
  const c = r.slice.counts;
  assert.equal(
    c.escaped + c.interior + c.undecided + c.precision + c.pending,
    (base.cells + 1) ** 3,
  );
  assert.ok(c.attempts > 0 && c.solving > 0);
  assert.equal(r.spatial.implicit.sections.length, 3);
  assert.ok(r.spatial.implicit.components.length === 1);
  for (const [edit, field] of [
    [{ cells: 25 }, "cells"],
    [{ c: [3, 3, 0, 0] }, "c"],
    [{ level: 62 }, "level"],
    [{ solve: 17 }, "solve"],
    [{ window: 0 }, "window"],
  ])
    assert.equal(
      JSON.parse(
        globalThis.tangentGardenQuaternion(
          JSON.stringify({ ...base, ...edit }),
        ),
      ).field,
      field,
    );
  // A passage frame's slice is the engine's: at either end the shell's
  // reach, ρ plus its margin here, and nothing is drawn.
  for (const passage of [0, 1]) {
    const end = globalThis.tangentGardenQuaternion(
      JSON.stringify({ ...base, passage }),
    );
    assert.equal(typeof end, "object", end);
    const e = JSON.parse(end.json).quaternion.slice;
    assert.ok(e.extent.reach > rho && e.extent.reach < rho + 0.2, e.extent);
    assert.equal(e.request.slice, e.extent.reach * (2 * passage - 1));
    assert.equal(end.implicit.triangles.length, 0);
  }
  assert.match(
    JSON.parse(
      globalThis.tangentGardenQuaternion(
        JSON.stringify({ ...base, passage: 1.5 }),
      ),
    ).error,
    /progress/,
  );
}

// Finite fractal reliefs (#563): the requests the relief
// workshop sends for a Sierpiński generation and for a Julia set's
// distance contour, built by the page's own code, prepare validated
// reliefs that name their source; a level past the field is refused by
// its index, and a generation past the relief's points by the generation,
// before any work.
{
  const settings = defaultRelief("fractal");
  assert.equal(settings.tolerance, 0.2);
  const tri = recursiveRelief(
    { family: "sierpinski", generation: 3, ratio: 0.5 },
    "Sierpiński triangle",
  );
  let raw = globalThis.tangentGardenFractalSolid(
    JSON.stringify(
      fractalRequest(fractalSourceOf(tri.draft), "Sierpiński", settings),
    ),
  );
  assert.equal(typeof raw, "object", raw);
  let report = JSON.parse(raw.json);
  assert.equal(report.validated, true, JSON.stringify(report.checks));
  assert.equal(report.fractal.recursive.primitives, 27);
  assert.equal(report.source.pieces, 1);
  const julia = escapeRelief(
    {
      c: { x: -0.1226, y: 0.7449 },
      iterations: 1024,
      parameter: { x: -0.65, y: 0, span: 3.3 },
      // dynamicalHome's framing for this c.
      dynamical: {
        x: 0,
        y: 0,
        span: (2.75 * (1 + Math.sqrt(1 + 4 * Math.hypot(-0.1226, 0.7449)))) / 2,
      },
    },
    "Julia",
  );
  const start = performance.now();
  const q = fractalRequest(fractalSourceOf(julia.draft), "Julia", settings);
  raw = globalThis.tangentGardenFractalSolid(JSON.stringify(q));
  assert.equal(typeof raw, "object", raw);
  report = JSON.parse(raw.json);
  assert.equal(report.validated, true, JSON.stringify(report.checks));
  const level = report.fractal.contour.levels[0];
  assert.deepEqual(
    [level.loops, level.open, level.unresolved, level.ambiguous],
    [1, 0, 0, 0],
  );
  assert.equal(report.fractal.contour.version, "escape/1");
  console.log(
    `Fractal relief WASM: ${report.fractal.work.samples} samples, ${(performance.now() - start).toFixed(0)} ms`,
  );
  const far = JSON.parse(
    globalThis.tangentGardenFractalSolid(
      JSON.stringify({
        ...q,
        source: {
          ...q.source,
          contour: {
            ...q.source.contour,
            levels: [q.source.contour.levels[0], 40],
          },
        },
      }),
    ),
  );
  assert.equal(far.field, "source.contour.levels.1");
  // Stepped levels (#745): the workshop's request with its steps, each
  // level two layers above the one below, toward the set.
  const two = { ...julia.draft, field: "smooth", first: 3, step: 1, count: 2 };
  two.rise = { layers: 2 };
  const sq = fractalRequest(
    fractalSourceOf(two),
    "Julia",
    settings,
    fractalSteps(two, settings.treatment),
  );
  assert.deepEqual(sq.steps, { layers: 2 });
  raw = globalThis.tangentGardenFractalSolid(JSON.stringify(sq));
  assert.equal(typeof raw, "object", raw);
  report = JSON.parse(raw.json);
  assert.equal(report.validated, true, JSON.stringify(report.checks));
  assert.deepEqual(
    report.fractal.steps.levels.map((l) => [l.rank, l.layer, l.from]),
    [
      [0, 14, 9],
      [1, 16, 15],
    ],
  );
  let top = 0;
  for (let i = 2; i < raw.vertices.length; i += 3)
    top = Math.max(top, raw.vertices[i]);
  assert.ok(Math.abs(top - 3.2) < 1e-9 && report.top === top, `top ${top}`);
  const hung = JSON.parse(
    globalThis.tangentGardenFractalSolid(
      JSON.stringify({ ...sq, design: { ...sq.design, faceDown: true } }),
    ),
  );
  assert.equal(hung.field, "steps.layers");
  // The workshop offers no generation 13 (a study there opens at 12), so
  // only a link asks for it.
  const deep = recursiveRelief(
    { family: "sierpinski", generation: 13, ratio: 0.5 },
    "Sierpiński triangle",
  );
  assert.equal(deep.draft.generation, 12);
  const refused = JSON.parse(
    globalThis.tangentGardenFractalSolid(
      JSON.stringify(
        fractalRequest(
          fractalSourceOf({ ...deep.draft, generation: 13 }),
          "Sierpiński",
          settings,
        ),
      ),
    ),
  );
  assert.equal(refused.field, "source.recursive.generation");
  assert.match(refused.error, /4,782,969 corners/);
}

// The rolling oloid (oloid; docs/mathematics.md, The rolling oloid), on
// the arrays the bridge returns, against the body written out here from
// its definition: each sampled frame rests the ruling at its φ on the
// floor with the body above it and its supporting plane's outward normal
// straight down; the material at the contact does not move; the poses
// run on continuously across every seam, on both sides of it; and the
// roll moves on its travel each cycle. A listed instant is the grid's
// frame bit for bit, and refusals name their fields.
{
  const third = Math.PI / 3;
  // The ruling at φ in the local frame of a unit body: sheet 0 from its
  // definition, sheet k its image under S^k, (x, y, z) ↦ (−x, −z, y), with
  // the ends exchanged on odd sheets so P1 stays on C1.
  const ruling = (phi) => {
    const f = ((phi % 4) + 4) % 4;
    const k = Math.min(3, Math.floor(f));
    const u = f - k;
    const t = third + 2 * third * u * u;
    const cs = Math.min(1, Math.cos(t) / (1 - Math.cos(t)));
    let a = [-0.5 + Math.cos(t), Math.sin(t), 0];
    let b = [0.5 + cs, 0, Math.sqrt(Math.max(0, 1 - cs * cs))];
    for (let j = 0; j < k; j++) {
      a = [-a[0], -a[2], a[1]];
      b = [-b[0], -b[2], b[1]];
    }
    return k % 2 ? [b, a] : [a, b];
  };
  const apply = (poses, i, p, r = 1) =>
    [0, 1, 2].map(
      (row) =>
        poses[12 * i + 3 * row] * p[0] * r +
        poses[12 * i + 3 * row + 1] * p[1] * r +
        poses[12 * i + 3 * row + 2] * p[2] * r +
        poses[12 * i + 9 + row],
    );
  // The body's support function: each circle reaches n·c plus the length
  // of n's part in its plane.
  const support = (n) =>
    Math.max(
      -0.5 * n[0] + Math.hypot(n[0], n[1]),
      0.5 * n[0] + Math.hypot(n[0], n[2]),
    );
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const roll = (q) => {
    const raw = globalThis.tangentGardenOloidRoll(JSON.stringify(q));
    assert.equal(typeof raw, "object", raw);
    return { ...JSON.parse(raw.json), ...raw.fields };
  };
  const frames = (q) => {
    const raw = globalThis.tangentGardenOloidFrames(JSON.stringify(q));
    assert.equal(typeof raw, "object", raw);
    return { ...JSON.parse(raw.json), ...raw.fields };
  };
  const travel = 4.83679830462458;
  for (const r of [1, 2.5]) {
    const source = { version: 1, radius: r };
    const samples = 60;
    const start = performance.now();
    const R = roll({ source, cycles: 2, samples });
    const ms = performance.now() - start;
    const n = 2 * 4 * samples + 1;
    assert.equal(R.frames, n);
    for (const [name, width] of [
      ["phi", 1],
      ["poses", 12],
      ["ends", 6],
      ["envelope", 1],
      ["support", 1],
      ["slip", 2],
    ]) {
      assert.ok(R[name] instanceof Float64Array, name);
      assert.equal(R[name].length, width * n, name);
    }
    assert.equal(R.rulings.length, 9 * (4 * samples + 1));
    assert.equal(R.circles.length, 6 * (R.chords + 1));
    assert.ok(
      Math.abs(R.travel - travel * r) < 1e-12 * r,
      `travel ${R.travel}`,
    );
    assert.ok(Math.abs(R.strip - 4 * Math.PI * r * r) < 1e-9 * r * r);
    assert.ok(Math.abs(R.rulingLength - Math.sqrt(3) * r) < 1e-15 * r);
    let worst = { height: 0, normal: 0, lowest: 0, step: 0, ends: 0 };
    for (let i = 0; i < n; i++) {
      const phi = R.phi[i];
      assert.equal(phi, i / samples);
      const [p1, p2] = ruling(phi);
      const e1 = apply(R.poses, i, p1, r),
        e2 = apply(R.poses, i, p2, r);
      // Contact height and the ends Go reports.
      worst.height = Math.max(worst.height, Math.abs(e1[2]), Math.abs(e2[2]));
      worst.ends = Math.max(
        worst.ends,
        dist(e1, [...R.ends.subarray(6 * i, 6 * i + 3)]),
        dist(e2, [...R.ends.subarray(6 * i + 3, 6 * i + 6)]),
      );
      // The body's direction the pose turns straight down is outward
      // normal to a plane holding the ruling: the farthest the body
      // reaches that way, at both ends.
      const down = [0, 1, 2].map((k) => -R.poses[12 * i + 6 + k]);
      const h = support(down);
      worst.normal = Math.max(
        worst.normal,
        Math.abs(h - (down[0] * p1[0] + down[1] * p1[1] + down[2] * p1[2])),
        Math.abs(h - (down[0] * p2[0] + down[1] * p2[1] + down[2] * p2[2])),
      );
      // Nothing below the floor: each circle's lowest point, in closed
      // form, at height zero, as Go's residual says.
      for (const [c, axis] of [
        [[-0.5, 0, 0], 2],
        [[0.5, 0, 0], 1],
      ]) {
        const cz = apply(R.poses, i, c, r)[2];
        const nz = R.poses[12 * i + 6 + axis];
        const low = cz - r * Math.sqrt(Math.max(0, 1 - nz * nz));
        worst.lowest = Math.max(worst.lowest, Math.abs(low));
        assert.ok(
          Math.abs(low) <= R.support[i] + 1e-14 * r,
          `low ${low} at ${i}, support ${R.support[i]}`,
        );
      }
      // Continuity: each step moves the body by at most its distance in φ
      // times the speed of its farthest point, on both sides of a seam.
      if (i > 0) {
        let moved = 0;
        for (const p of [p1, p2, [1.5, 0, 0], [-1.5, 0, 0], [0, 0, 0]])
          moved = Math.max(
            moved,
            dist(apply(R.poses, i, p, r), apply(R.poses, i - 1, p, r)),
          );
        worst.step = Math.max(worst.step, moved / r);
      }
    }
    assert.ok(worst.height < 1e-14 * r * 10, `contact height ${worst.height}`);
    assert.ok(worst.ends < 1e-13 * r, `ends ${worst.ends}`);
    assert.ok(worst.normal < 1e-14 * 10, `normal ${worst.normal}`);
    assert.ok(worst.lowest < 1e-14 * r * 10, `lowest ${worst.lowest}`);
    assert.ok(R.worst.support < 1e-13 * r, `support ${R.worst.support}`);
    assert.equal(R.worst.support, Math.max(...R.support));
    // The fastest material point turns about the contact at most a couple
    // of radii a unit of φ: no step jumps.
    assert.ok(worst.step < (4 / samples) * 1.1, `step ${worst.step}`);
    // No slip: Go's residual falls as the step's square, a hundredfold from
    // 10⁻³ to 10⁻⁴, and is small.
    assert.ok(
      R.worst.slip[0] < 1e-5 * r && R.worst.slip[1] < 1e-7 * r,
      `slip ${R.worst.slip}`,
    );
    // Total ground displacement: two cycles' travel along +x, turned back
    // to the start.
    const last = n - 1;
    assert.ok(
      Math.abs(R.poses[12 * last + 9] - R.poses[9] - 2 * travel * r) <
        1e-12 * r,
    );
    assert.ok(Math.abs(R.poses[12 * last + 10] - R.poses[10]) < 1e-12 * r);
    for (let k = 0; k < 9; k++)
      assert.ok(Math.abs(R.poses[12 * last + k] - R.poses[k]) < 1e-12);
    // Each end's floor trace is its circle's 240° arc unrolled twice a
    // cycle: 8π/3 a cycle, as a polygon converging from below.
    for (const end of [0, 3]) {
      let length = 0;
      for (let i = 1; i <= 4 * samples; i++)
        length += dist(
          [...R.ends.subarray(6 * i + end, 6 * i + end + 3)],
          [...R.ends.subarray(6 * (i - 1) + end, 6 * (i - 1) + end + 3)],
        );
      assert.ok(
        length < (8 * Math.PI * r) / 3 &&
          length > ((8 * Math.PI * r) / 3) * (1 - 1e-3),
        `trace ${length}`,
      );
    }
    // Instants asked for by list are the grid's frames, bit for bit; just
    // either side of every seam the material at the contact stays put.
    const listed = [0, 1, 7 / samples, 4, 5.5, 8];
    const L = frames({ source, phi: listed });
    assert.equal(L.count, listed.length);
    for (const [j, phi] of listed.entries()) {
      const i = Math.round(phi * samples);
      for (const name of ["poses", "ends"]) {
        const w = name === "poses" ? 12 : 6;
        assert.deepEqual(
          [...L[name].subarray(w * j, w * j + w)],
          [...R[name].subarray(w * i, w * i + w)],
          `${name} at φ ${phi}`,
        );
      }
    }
    const h = 1e-4;
    for (let seam = 0; seam <= 8; seam++)
      for (const side of [-1, 1]) {
        const phi = seam + side * 5 * h;
        if (phi < 0 || phi > 8) continue;
        const F = frames({
          source,
          phi: [phi, phi + side * h, phi + 2 * side * h],
        });
        const [p1, p2] = ruling(phi);
        for (const p of [p1, p2]) {
          const a = apply(F.poses, 0, p, r),
            b = apply(F.poses, 1, p, r),
            c = apply(F.poses, 2, p, r);
          // One-sided, second order, away from the seam.
          const v = [0, 1, 2].map(
            (k) => (-3 * a[k] + 4 * b[k] - c[k]) / (2 * h),
          );
          const speed = Math.hypot(...v);
          assert.ok(speed < 1e-6 * r, `slip ${speed} at φ ${phi}`);
        }
        assert.ok(
          Math.abs(F.ends[2]) < 1e-13 * r && Math.abs(F.ends[5]) < 1e-13 * r,
        );
      }
    console.log(
      `Oloid WASM: radius ${r}, ${n} frames in ${ms.toFixed(0)} ms, contact height ${worst.height.toExponential(1)}, normal ${worst.normal.toExponential(1)}, slip ${R.worst.slip[1].toExponential(1)}`,
    );
  }
  const refusals = [
    [
      globalThis.tangentGardenOloidRoll,
      { source: { version: 1, radius: 0 }, cycles: 1, samples: 4 },
      "source.radius",
    ],
    [
      globalThis.tangentGardenOloidRoll,
      { source: { version: 2, radius: 1 }, cycles: 1, samples: 4 },
      "source.version",
    ],
    [
      globalThis.tangentGardenOloidRoll,
      { source: { version: 1, radius: 1 }, cycles: 0, samples: 4 },
      "cycles",
    ],
    [
      globalThis.tangentGardenOloidRoll,
      { source: { version: 1, radius: 1 }, cycles: 1, samples: 0 },
      "samples",
    ],
    [
      globalThis.tangentGardenOloidFrames,
      { source: { version: 1, radius: 1 }, phi: [1, -1] },
      "phi.1",
    ],
    [
      globalThis.tangentGardenOloidFrames,
      { source: { version: 1, radius: 1 }, phi: [1], extra: 1 },
      undefined,
    ],
  ];
  for (const [call, q, field] of refusals) {
    const reply = JSON.parse(call(JSON.stringify(q)));
    assert.ok(reply.error, JSON.stringify(q));
    assert.equal(reply.field, field, JSON.stringify(q));
  }
}

process.exit(0);

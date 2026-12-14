// Save wall guide (#760; docs/usage.md, A wall guide): the true-size paper
// guide for a relief's hidden seat or pair (wall-guide.ts), on Letter or
// A4 sheets or one full-size page, with a faint picture of the front drawn
// from the prepared solid. The paper is a preference kept on this device,
// never in a link.
import { useState } from "react";
import { Field } from "../Field";
import { tiered } from "../help";
import { saveFile } from "../export-image";
import { plotPalette } from "../palette";
import { mix } from "../plaque-view";
import type { ColorScheme } from "../color-schemes";
import {
  paperLabels,
  wallGuidePdf,
  type GuideArt,
  type Paper,
} from "../wall-guide";
import { placementPdf } from "../placement-guide";
import type { KeyholeReport, Mount } from "./keyhole";

const paperKey = "tangent-garden.guide-paper";
// Regions that print on Letter; elsewhere A4.
const letterRegions = new Set([
  "US",
  "CA",
  "MX",
  "PH",
  "CL",
  "CO",
  "VE",
  "CR",
  "GT",
  "PA",
  "PR",
  "SV",
  "NI",
  "DO",
]);
export function defaultPaper(
  language = globalThis.navigator?.language ?? "",
): Paper {
  const region = language.split("-")[1]?.toUpperCase();
  return region && letterRegions.has(region) ? "letter" : "a4";
}
function storedPaper(): Paper {
  try {
    const v = localStorage.getItem(paperKey);
    if (v === "letter" || v === "a4" || v === "full") return v;
  } catch {
    /* Storage denied: the region decides. */
  }
  return defaultPaper();
}
function rememberPaper(p: Paper) {
  try {
    localStorage.setItem(paperKey, p);
  } catch {
    /* The choice still holds on this page. */
  }
}

export const guideHelp = {
  paper: tiered(
    "Sheets taped at their crosses, or one page for a large-format printer.",
    "Sheets overlap by 20 mm, each trimmed along its dashed line. Print at 100% (Actual size), never fit to page: every sheet's 50 mm bar checks the scale.",
  ),
};

// A bonded hanger's parts (#763): the package Go wrote, the hanger and two
// spacers, each standing on its wall face.
export function FittingSave({
  fitting,
  file,
  disabled,
}: {
  fitting?: Uint8Array;
  // The file's name, without .3mf.
  file: string;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      className="lace-workshop-save"
      disabled={disabled || !fitting}
      onClick={() =>
        fitting &&
        saveFile(
          new Blob([fitting as BlobPart], { type: "model/3mf" }),
          `${file}-hanger-and-spacers.3mf`,
        )
      }
    >
      Save hanger and spacers (3MF) ↓
    </button>
  );
}

type Mesh = { vertices: ArrayLike<number>; triangles: ArrayLike<number> };

// The front, faint: each upward face, lowest first, in the scheme's ink
// mixed toward the paper by its height, 4 pixels a millimeter up to 1200.
async function paintFront(
  solid: Mesh,
  radius: number,
  scheme: ColorScheme,
): Promise<GuideArt | undefined> {
  const size = Math.min(1200, Math.ceil(8 * radius));
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  if (!g) return undefined;
  const p = plotPalette(false, scheme);
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, size, size);
  const k = size / (2 * radius);
  const X = (x: number) => size / 2 + x * k,
    Y = (y: number) => size / 2 - y * k;
  const v = solid.vertices,
    t = solid.triangles;
  // Each upward face's height and area; the level with the most area is
  // the plaque's surface, drawn palest, and the art darker the farther it
  // stands above or sinks below it. Faces hidden under others, such as a
  // seat's lip, are painted over, since the lowest go first.
  const up: [number, number][] = [];
  const area = new Map<number, number>();
  for (let i = 0; i < t.length; i += 3) {
    const a = 3 * t[i],
      b = 3 * t[i + 1],
      d = 3 * t[i + 2];
    const cross =
      (v[b] - v[a]) * (v[d + 1] - v[a + 1]) -
      (v[b + 1] - v[a + 1]) * (v[d] - v[a]);
    if (cross <= 0) continue;
    const z = (v[a + 2] + v[b + 2] + v[d + 2]) / 3;
    up.push([i, z]);
    const key = Math.round(z * 1e4) / 1e4;
    area.set(key, (area.get(key) ?? 0) + cross);
  }
  let surface = 0,
    most = -1;
  for (const [z, a] of area) if (a > most) [surface, most] = [z, a];
  let reach = 0;
  for (const [, z] of up) reach = Math.max(reach, Math.abs(z - surface));
  up.sort((x, y) => x[1] - y[1]);
  for (const [i, z] of up) {
    const a = 3 * t[i],
      b = 3 * t[i + 1],
      d = 3 * t[i + 2];
    const s = reach > 0 ? Math.abs(z - surface) / reach : 0;
    const ink = mix(p.base, "#ffffff", 0.12 + 0.33 * s);
    g.fillStyle = g.strokeStyle = ink;
    g.lineWidth = 0.6;
    g.beginPath();
    g.moveTo(X(v[a]), Y(v[a + 1]));
    g.lineTo(X(v[b]), Y(v[b + 1]));
    g.lineTo(X(v[d]), Y(v[d + 1]));
    g.closePath();
    g.fill();
    g.stroke();
  }
  const blob = await new Promise<Blob | null>((done) =>
    c.toBlob(done, "image/jpeg", 0.85),
  );
  if (!blob) return undefined;
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    width: size,
    height: size,
    box: [-radius, -radius, radius, radius],
  };
}

// The paper choice and the button, beside Save 3MF.
export function WallGuideSave({
  report,
  mount,
  solid,
  radius,
  title,
  file,
  disabled,
  scheme,
}: {
  report: KeyholeReport;
  mount: Mount;
  solid: Mesh;
  // The round plaque's radius, mm, about the origin.
  radius: number;
  title: string;
  // The file's name, without .pdf.
  file: string;
  disabled: boolean;
  scheme: ColorScheme;
}) {
  const [paper, setPaper] = useState<Paper>(storedPaper);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const art = await paintFront(solid, radius, scheme);
      const outline = Array.from({ length: 360 }, (_, i): [number, number] => [
        radius * Math.cos((i * Math.PI) / 180),
        radius * Math.sin((i * Math.PI) / 180),
      ]);
      // As bytes, not application/pdf: iOS Safari would open a PDF in
      // place of the workshop instead of saving it.
      const { bytes } = wallGuidePdf(
        { report, mount, outline, art, title },
        paper,
      );
      saveFile(
        new Blob([bytes as BlobPart], { type: "application/octet-stream" }),
        `${file}-wall-guide-${paper}.pdf`,
      );
    } finally {
      setBusy(false);
    }
  }
  function place() {
    const { bytes } = placementPdf({ report, mount, radius, title }, paper);
    saveFile(
      new Blob([bytes as BlobPart], { type: "application/octet-stream" }),
      `${file}-placement-template-${paper}.pdf`,
    );
  }
  return (
    <div className="wall-guide">
      <Field
        label={report.bonded ? "Guide paper" : "Wall guide paper"}
        help={guideHelp.paper}
      >
        <select
          value={paper}
          onChange={(e) => {
            const v = e.currentTarget.value as Paper;
            setPaper(v);
            rememberPaper(v);
          }}
        >
          {(["letter", "a4", "full"] as const).map((v) => (
            <option key={v} value={v}>
              {paperLabels[v]}
            </option>
          ))}
        </select>
      </Field>
      <button
        type="button"
        className="lace-workshop-save"
        disabled={disabled || busy}
        onClick={() => void save()}
      >
        Save wall guide (PDF) ↓
      </button>
      {report.bonded && (
        <button
          type="button"
          className="lace-workshop-save"
          disabled={disabled || busy}
          onClick={place}
        >
          Save placement template (PDF) ↓
        </button>
      )}
      <p className="note">
        {report.bonded
          ? "Where the fastener goes on the wall, and where the hanger and spacers go on the back, at true size. Print at 100% (Actual size), never fit to page."
          : "Where the fasteners go, at true size. Print at 100% (Actual size), never fit to page."}
      </p>
    </div>
  );
}

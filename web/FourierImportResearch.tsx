// #583 research, only with ?research=583: choose how Use current curve
// imports a source, and read what each step cost on this device. Nothing
// here is shown, saved or linked without the parameter.
import { count as formatCount, readout } from "./number-format";
import type {
  FitResearch,
  ImportPolicy,
  ImportRepresentation,
} from "./fourier-fit";

export const researchDefault: ImportPolicy = {
  representation: "source",
  caps: { points: 16384, evaluations: 131072 },
  samples: 4096,
  band: 1000,
};

const representations: [ImportRepresentation, string][] = [
  ["source", "Source parameter"],
  ["analytic", "Analytic terms"],
  ["arc-length", "Arc length"],
];
const capPairs = [
  [4096, 32768],
  [8192, 65536],
  [16384, 131072],
];
const resolutions = [
  [1024, 64],
  [1024, 256],
  [4096, 256],
  [4096, 1000],
  [16384, 1000],
];

export function ImportResearchPanel({
  policy,
  onChange,
  disabled,
}: {
  policy: ImportPolicy;
  onChange: (policy: ImportPolicy) => void;
  disabled: boolean;
}) {
  return (
    <fieldset className="fit-research" data-testid="import-research">
      <legend>Import research (#583)</legend>
      <label>
        Representation{" "}
        <select
          aria-label="Representation"
          disabled={disabled}
          value={policy.representation}
          onChange={(e) =>
            onChange({
              ...policy,
              representation: e.target.value as ImportRepresentation,
            })
          }
        >
          {representations.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Outline caps{" "}
        <select
          aria-label="Outline caps"
          disabled={disabled}
          value={`${policy.caps.points}`}
          onChange={(e) => {
            const [points, evaluations] = capPairs.find(
              ([p]) => p === +e.target.value,
            )!;
            onChange({ ...policy, caps: { points, evaluations } });
          }}
        >
          {capPairs.map(([p, e]) => (
            <option key={p} value={p}>
              {formatCount(p)} points · {formatCount(e)} evaluations
            </option>
          ))}
        </select>
      </label>
      <label>
        Samples · band{" "}
        <select
          aria-label="Samples and band"
          disabled={disabled}
          value={`${policy.samples}/${policy.band}`}
          onChange={(e) => {
            const [samples, band] = e.target.value.split("/").map(Number);
            onChange({ ...policy, samples, band });
          }}
        >
          {resolutions.map(([s, b]) => (
            <option key={`${s}/${b}`} value={`${s}/${b}`}>
              {formatCount(s)} · ±{formatCount(b)}
            </option>
          ))}
        </select>
      </label>
    </fieldset>
  );
}

const ms = (v?: number) => (v === undefined ? "–" : `${readout(v, 3)} ms`);
const mb = (v?: number) =>
  v === undefined ? "–" : `${readout(v / 1048576, 3)} MB`;
const names: Record<ImportRepresentation, string> = {
  source: "source parameter",
  analytic: "analytic terms",
  "arc-length": "arc length",
};

export function ImportResearchReadout({
  research,
  drawMs,
  topFrequency,
}: {
  research?: FitResearch;
  drawMs?: number;
  topFrequency?: number;
}) {
  if (!research) return null;
  const f = research.fidelity;
  return (
    <dl className="fit-research-readout" data-testid="import-research-readout">
      <dt>Fitted</dt>
      <dd>
        {names[research.representation]}
        {research.edited ? " of the outline polygon" : ""} ·{" "}
        {formatCount(research.available)} terms available
        {topFrequency !== undefined &&
          ` · fastest selected ${formatCount(topFrequency)}`}
      </dd>
      <dt>Independent error</dt>
      <dd>
        {f
          ? `${readout(f.maxError / f.extent, 3)} of the extent (max), ${readout(f.rmsError / f.extent, 3)} (RMS), ${formatCount(f.samples)} checks in ${ms(research.fidelityMs)}`
          : "not checked: no source for an edited outline"}
      </dd>
      <dt>Last action</dt>
      <dd>{research.action || "–"}</dd>
      <dt>Go preparation</dt>
      <dd>
        {ms(research.prepareMs)} · select {ms(research.selectMs)}
      </dd>
      <dt>Worker call · parse</dt>
      <dd>
        {ms(research.workerMs)} · {ms(research.parseMs)} ·{" "}
        {readout((research.replyBytes ?? 0) / 1024, 4)} KB reply
      </dd>
      <dt>Round trip · frame · draw</dt>
      <dd>
        {ms(research.roundTripMs)} · {ms(research.frameMs)} · {ms(drawMs)}
      </dd>
      <dt>Memory</dt>
      <dd>
        WASM {mb(research.memoryBytes)} · Go heap after GC{" "}
        {mb(research.heapBytes)} of {mb(research.sysBytes)}
      </dd>
      <dt>Lace · roots · shortening</dt>
      <dd>
        {topFrequency !== undefined && topFrequency > 64
          ? `refused: frequency ${formatCount(topFrequency)} is beyond their ±64`
          : "frequencies within their ±64; each still applies its own admission"}
      </dd>
    </dl>
  );
}

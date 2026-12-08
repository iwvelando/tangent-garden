// #704 research: longer three-body histories, only with ?research=704.
// Without it the app is unchanged, and nothing from this branch merges.
const query = new URLSearchParams(
  typeof location === "undefined" ? "" : location.search,
);
export const research704 = query.get("research") === "704";
// Whether long trails are drawn as SVG paths, as the shipped study draws its
// own: with &draw=svg, and by the bench to compare.
export const trails = { svg: query.get("draw") === "svg" };
// The longest history the shipped path prepares; longer ones keep the
// integrator's own steps.
export const shippedDuration = 100;

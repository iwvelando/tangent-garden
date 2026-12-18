// Research for #881, not for merge: the 3D title oracle of
// notebook-consistency.spec.ts, copied verbatim so a folded walk can use it.
export function expectedTitle(label: string): string {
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
  return label === "A knot through perpendiculars" ||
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
                                      : "A ribbon of tangent lines";
}

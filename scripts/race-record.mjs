// The race pass's record (scripts/go-race-exempt.json) as the planner and
// the change runner read it (#919): what a change to it says, and whether a
// run then bears that out. Whether an exemption is sound is for the guard
// alone (scripts/raceguard), which reads the whole record again on every
// run. This reader decides only that a change is one of membership, so the
// plan need not expand to the full suite, and refuses whatever is not
// plainly that.

// One object, `exempt` and optionally `joined`, as the guard reads it
// (scripts/raceguard/record.go), and narrower: a string holds no escape, a
// package is a plain import path and a name is one Go lists. JSON.parse
// would keep the last of two equal keys and drop the first unnoticed.
export function parseRaceRecord(text) {
  let at = 0;
  const skip = () => {
    while (/[ \t\r\n]/.test(text[at] ?? "")) at++;
  };
  const next = (c) => {
    skip();
    if (text[at] !== c) return false;
    at++;
    return true;
  };
  const need = (c, what) => {
    if (!next(c)) throw new Error(`${what} is not plain JSON of its kind`);
  };
  const string = (what) => {
    skip();
    const m = /"([^"\\\u0000-\u001f\ufffd]+)"/y;
    m.lastIndex = at;
    const found = m.exec(text);
    if (!found) throw new Error(`${what} is not a plain name`);
    at = m.lastIndex;
    return found[1];
  };
  // Items up to `close`, separated by single commas.
  const items = (close, what, item) => {
    if (next(close)) return;
    do item();
    while (next(","));
    need(close, what);
  };
  const object = (what, value) => {
    const out = {};
    need("{", what);
    items("}", what, () => {
      const key = string(`a key of ${what}`);
      // Assigning it would set the object's prototype and hold nothing.
      if (key === "__proto__") throw new Error(`${what} names ${key}`);
      if (Object.hasOwn(out, key))
        throw new Error(`${what} names ${key} twice`);
      need(":", what);
      out[key] = value(key);
    });
    return out;
  };
  const packages = (what, value) =>
    object(what, (pkg) => {
      if (!/^[\w-]+(?:\.[\w-]+)*(?:\/[\w-]+(?:\.[\w-]+)*)*$/.test(pkg))
        throw new Error(`${what} names ${pkg}, which is no plain package`);
      return value(pkg);
    });
  const names = (pkg) => {
    const what = `exempt ${pkg}`;
    const out = [];
    need("[", what);
    items("]", what, () => {
      const name = string(`a name in ${what}`);
      if (!/^(?:Test|Example|Fuzz)[\p{L}\p{Nd}_]*$/u.test(name))
        throw new Error(`${what} holds ${name}, which Go never lists`);
      if (out.includes(name)) throw new Error(`${what} names ${name} twice`);
      out.push(name);
    });
    if (!out.length) throw new Error(`${what} is empty`);
    return out;
  };
  const record = object("the record", (key) => {
    if (key === "exempt") return packages(key, names);
    if (key === "joined")
      return packages(key, (pkg) =>
        object(`joined ${pkg}`, (site) => string(`joined ${pkg} ${site}`)),
      );
    throw new Error(`the record has an unknown key ${key}`);
  });
  if (!record.exempt) throw new Error("the record has no exempt");
  skip();
  if (at !== text.length) throw new Error("more follows the record");
  return record;
}

const sortedEntries = (o) =>
  Object.entries(o ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

// What a change to the record says, by package: the targets it exempts
// (`added`), those it returns to the race pass (`removed`), and how many
// each package it changes now exempts (`exempt`); or why it is not one of
// membership alone (`refused`). Order and layout say nothing.
export function raceRecordChange(before, after) {
  const read = (text, side) => {
    if (typeof text !== "string")
      return { refused: `the ${side}'s record could not be read` };
    try {
      return parseRaceRecord(text);
    } catch (error) {
      return {
        refused: `the ${side}'s record does not read: ${error.message}`,
      };
    }
  };
  const old = read(before, "base");
  if (old.refused) return old;
  const now = read(after, "candidate");
  if (now.refused) return now;
  const joins = (r) =>
    JSON.stringify(
      sortedEntries(r.joined).map(([pkg, sites]) => [
        pkg,
        sortedEntries(sites),
      ]),
    );
  if (joins(old) !== joins(now))
    return {
      refused:
        "it changes which code is reviewed as joining the work it starts",
    };
  const less = (from, other) =>
    Object.fromEntries(
      sortedEntries(from.exempt)
        .map(([pkg, names]) => [
          pkg,
          names.filter((n) => !other.exempt[pkg]?.includes(n)).sort(),
        ])
        .filter(([, names]) => names.length),
    );
  const added = less(now, old);
  const removed = less(old, now);
  return {
    added,
    removed,
    exempt: Object.fromEntries(
      changedPackages({ added, removed }).map((pkg) => [
        pkg,
        now.exempt[pkg]?.length ?? 0,
      ]),
    ),
  };
}

// The packages whose exemptions a change adds to or returns.
export const changedPackages = ({ added, removed }) =>
  [...new Set([...Object.keys(added), ...Object.keys(removed)])].sort();

// A change in words, a few targets of each package named.
export function describeChange({ added, removed }) {
  const names = (by) =>
    sortedEntries(by)
      .map(([pkg, list]) => {
        const more = list.length - 6;
        return `${pkg.slice(pkg.indexOf("/") + 1)} ${list.slice(0, 6).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
      })
      .join("; ");
  return (
    [
      Object.keys(added).length && `natively only from now: ${names(added)}`,
      Object.keys(removed).length && `back under race: ${names(removed)}`,
    ]
      .filter(Boolean)
      .join("; ") || "the same targets, written differently"
  );
}

// What a run of both passes (go-race.mjs --local's record) does not show of
// a change to the record: each target it exempts left out of the race pass
// and run natively, each one it returns run in both, and every other target
// of those packages owed to the race pass or exempt from it, never neither.
export function exemptionGaps(record, change) {
  const { added, removed, exempt = {} } = change;
  const out = [];
  const all = (names, why) => {
    for (const [pkg, list] of sortedEntries(names))
      for (const name of list) why(pkg, name);
  };
  if (!record) {
    all(added, (pkg, name) => out.push(`${pkg} ${name} (no record)`));
    all(removed, (pkg, name) => out.push(`${pkg} ${name} (no record)`));
    return out;
  }
  const race = (pkg) => record.race?.[pkg] ?? {};
  const native = (pkg) => record.native?.[pkg] ?? {};
  const ran = (entry, name) => Object.hasOwn(entry.tests ?? {}, name);
  all(added, (pkg, name) => {
    if (!race(pkg).exempt?.includes(name) || ran(race(pkg), name))
      out.push(
        `${pkg} ${name} (recorded as exempt, but not left out of the race pass)`,
      );
    if (!ran(native(pkg), name)) out.push(`${pkg} ${name} (no native result)`);
  });
  all(removed, (pkg, name) => {
    // A target the change also removed from the package owes nothing.
    if (!native(pkg).planned?.includes(name)) return;
    if (!ran(race(pkg), name))
      out.push(`${pkg} ${name} (returned to race, but no race result)`);
  });
  for (const [pkg, count] of sortedEntries(exempt)) {
    const left = race(pkg).exempt ?? [];
    if (left.length !== count)
      out.push(
        `${pkg} (the race pass left out ${left.length} targets, but ${count} are recorded)`,
      );
    // Only a package that keeps exemptions must build alike in both passes.
    if (count)
      for (const name of native(pkg).planned ?? [])
        if (
          !left.includes(name) &&
          !race(pkg).planned?.includes(name) &&
          !added[pkg]?.includes(name)
        )
          out.push(`${pkg} ${name} (neither owed to the race pass nor exempt)`);
  }
  return out;
}

// The changed targets a pass only skipped, with the reason. A skip is a
// result, so the run need not fail, but it does not show the target ran: an
// exempt one that skips natively ran nowhere.
export function exemptionSkips(record, { added, removed }) {
  const out = [];
  const look = (pass, names) => {
    for (const [pkg, list] of sortedEntries(names))
      for (const test of list) {
        const skipped = record?.[pass]?.[pkg]?.skipped ?? {};
        if (Object.hasOwn(skipped, test))
          out.push({ pkg, test, pass, reason: String(skipped[test]) });
      }
  };
  look("native", added);
  look("race", removed);
  look("native", removed);
  return out;
}

// What a local record shows of each pass, by target: found, exempt by
// design, passed, skipped, failed, and owed with no result.
export function goCounts(record) {
  if (!record) return null;
  const count = (packages) => {
    const n = {
      discovered: 0,
      exempt: 0,
      passed: 0,
      skipped: 0,
      failed: 0,
      missing: 0,
    };
    for (const p of Object.values(packages ?? {})) {
      const names = Object.keys(p.tests ?? {});
      const owed = new Set([...(p.planned ?? []), ...names]);
      const exempt = p.exempt?.length ?? 0;
      const failed = names.filter((t) => p.failed?.includes(t)).length;
      const skipped = names.filter((t) =>
        Object.hasOwn(p.skipped ?? {}, t),
      ).length;
      n.discovered += owed.size + exempt;
      n.exempt += exempt;
      n.failed += failed;
      n.skipped += skipped;
      n.passed += names.length - failed - skipped;
      n.missing += owed.size - names.length;
    }
    return n;
  };
  return {
    complete: record.complete === true,
    race: count(record.race),
    native: count(record.native),
  };
}

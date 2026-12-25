// Builds the bundled bright-star list, src/features/sky/celestial/brightStars.ts.
//
//   node scripts/bright-stars.mjs query <IAU-CSN.txt>    print the Wikidata SPARQL query
//   node scripts/bright-stars.mjs build <IAU-CSN.txt> <wikidata.json> [out.ts]
//                                     write brightStars.ts (or out.ts) and print a cross-check
//
// IAU-CSN.txt is https://www.pas.rochester.edu/~emamajek/WGSN/IAU-CSN.txt. It picks the stars and
// gives their names; its positions and magnitudes are only used to cross-check. wikidata.json is the
// answer of https://query.wikidata.org/sparql to the printed query, as application/sparql-results+json.
// Positions and magnitudes come from it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { format, resolveConfig } from 'prettier';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const listPath = path.join(root, 'src', 'features', 'sky', 'celestial', 'brightStars.ts');

// The query asks for a margin of fainter stars; the list keeps those Wikidata gives V <= 3.0.
const QUERY_MAG_LIMIT = 3.3;
const LIST_MAG_LIMIT = 3.0;
// Two stars closer than this are one point of light to the eye; the brighter one stays.
const MERGE_DEG = 0.05;
// The cross-check flags a star whose two sources differ by more than this.
const CHECK_DEG = 0.01;
const CHECK_MAG = 0.1;

const ENTITY = 'http://www.wikidata.org/entity/';
const QUALIFIER = 'http://www.wikidata.org/prop/qualifier/';
const DEGREE = `${ENTITY}Q28390`;
const UNITLESS = `${ENTITY}Q199`;
const J2000 = `${ENTITY}Q1264450`;
const V_BAND = `${ENTITY}Q4892529`;
const EPOCH = `${QUALIFIER}P6259`;
const FILTER = `${QUALIFIER}P1227`;
const RANKS = {
  'http://wikiba.se/ontology#PreferredRank': 2,
  'http://wikiba.se/ontology#NormalRank': 1,
  'http://wikiba.se/ontology#DeprecatedRank': 0,
};

function fail(message) {
  throw new Error(message);
}

// IAU-CSN rows are fixed width. The ASCII name fills the first 18 characters; every column from
// the constellation to the approval date is a single token, so they are read from the date back.
function parseCatalogue(text) {
  const updated = /^# Last updated (\d{4}-\d{2}-\d{2})/m.exec(text)?.[1];
  if (!updated) fail('IAU-CSN: no "Last updated" line');
  const stars = [];
  for (const line of text.split('\n')) {
    if (!/^[A-Za-z]/.test(line)) continue;
    const tokens = line.trim().split(/\s+/);
    const dateIndex = tokens.findIndex((token) => /^\d{4}-\d{2}-\d{2}$/.test(token));
    if (dateIndex < 14) fail(`IAU-CSN: cannot read row "${line}"`);
    const [mag, band, hip, hd, ra, dec] = tokens.slice(dateIndex - 6, dateIndex);
    if (line[17] !== ' ') fail(`IAU-CSN: name column overflows in "${line}"`);
    stars.push({
      asciiName: line.slice(0, 18).trim(),
      name: line.slice(18, 36).trim(),
      mag: Number(mag),
      band,
      hip: hip === '_' ? null : Number(hip),
      hd: hd === '_' ? null : Number(hd),
      raDeg: Number(ra),
      decDeg: Number(dec),
    });
  }
  return { updated, stars };
}

function queryStars(catalogue) {
  return catalogue.stars.filter(
    (star) => star.band === 'V' && star.mag <= QUERY_MAG_LIMIT && star.hip && star.hd,
  );
}

function valuesLines(entries, perLine) {
  const lines = [];
  for (let i = 0; i < entries.length; i += perLine) {
    lines.push(`      ${entries.slice(i, i + perLine).join(' ')}`);
  }
  return lines.join('\n');
}

// Every branch starts from the items the codes found, so it reads only their statements.
function branch(kind, body) {
  return `  {
    INCLUDE %items
${body}
    BIND("${kind}" AS ?kind)
  }`;
}

// Every statement of a quantity property, whatever its rank, with its unit, bounds and qualifiers,
// so the build step can choose by epoch, filter and rank.
function quantityBranch(property, kind) {
  return branch(
    kind,
    `    ?item p:${property} ?statement .
    ?statement wikibase:rank ?rank ;
      psv:${property} ?valueNode .
    ?valueNode wikibase:quantityAmount ?value .
    OPTIONAL {
      ?valueNode wikibase:quantityUnit ?unit .
      OPTIONAL { ?unit rdfs:label ?unitLabel . FILTER(LANG(?unitLabel) = "en") }
    }
    OPTIONAL { ?valueNode wikibase:quantityLowerBound ?lower . }
    OPTIONAL { ?valueNode wikibase:quantityUpperBound ?upper . }
    OPTIONAL {
      ?statement ?qualifier ?qualifierValue .
      FILTER(STRSTARTS(STR(?qualifier), "http://www.wikidata.org/prop/qualifier/P"))
      OPTIONAL {
        ?qualifierValue rdfs:label ?qualifierValueLabel .
        FILTER(LANG(?qualifierValueLabel) = "en")
      }
    }`,
  );
}

// Items are found by the HIP or the HD number of each star, written "HIP 32349" or "HIP32349".
// query.wikidata.org runs Blazegraph: the named subquery runs once, and with its optimizer off every
// branch runs in the written order, from the found items to their statements. Left to the
// optimizer, a branch can start from a whole property and run past the service's 60 s limit.
function queryText(stars) {
  const codes = stars.flatMap((star) =>
    [`HIP ${star.hip}`, `HIP${star.hip}`, `HD ${star.hd}`, `HD${star.hd}`].map((c) => `"${c}"`),
  );
  const branches = [
    branch(
      'code',
      `    ?item p:P528 ?statement .
    ?statement ps:P528 ?value ;
      wikibase:rank ?rank .
    FILTER(REGEX(?value, "^(HIP|HD) ?[0-9]+$"))`,
    ),
    branch('label', `    ?item rdfs:label ?value .\n    FILTER(LANG(?value) = "en")`),
    quantityBranch('P6257', 'ra'),
    quantityBranch('P6258', 'dec'),
    quantityBranch('P1215', 'magnitude'),
    `  {\n    BIND("retrieved" AS ?kind)\n    BIND(NOW() AS ?value)\n  }`,
  ];
  return `# Wikidata items of the IAU-CSN stars brighter than V ${QUERY_MAG_LIMIT}, found by their HIP or HD
# numbers, with their HIP and HD codes, English label and every statement of right ascension
# (P6257), declination (P6258) and apparent magnitude (P1215) with its qualifiers.
PREFIX p: <http://www.wikidata.org/prop/>
PREFIX ps: <http://www.wikidata.org/prop/statement/>
PREFIX psv: <http://www.wikidata.org/prop/statement/value/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX hint: <http://www.bigdata.com/queryHints#>
SELECT DISTINCT ?kind ?item ?statement ?rank ?value ?unit ?unitLabel ?lower ?upper ?qualifier
  ?qualifierValue ?qualifierValueLabel
WITH {
  SELECT DISTINCT ?item WHERE {
    VALUES ?code {
${valuesLines(codes, 8)}
    }
    ?codeStatement ps:P528 ?code .
    ?item p:P528 ?codeStatement .
  }
} AS %items
WHERE {
  hint:Query hint:optimizer "None" .
${branches.join('\n  UNION\n')}
}
`;
}

const USAGE =
  'usage: node scripts/bright-stars.mjs query <IAU-CSN.txt> | build <IAU-CSN.txt> <wikidata.json> [out.ts]';

function readCatalogue(file) {
  if (!file) fail(USAGE);
  return parseCatalogue(fs.readFileSync(file, 'utf8'));
}

// Groups the answer by item: its HIP and HD codes, English label and the statements of right
// ascension, declination and magnitude, each with rank, amount, unit, bounds and qualifiers.
function readWikidata(file) {
  if (!file) fail(USAGE);
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'))?.results?.bindings;
  if (!Array.isArray(rows)) fail(`${file}: not a SPARQL JSON answer`);
  let retrieved = null;
  const items = new Map();
  for (const row of rows) {
    const kind = row.kind?.value;
    const value = row.value?.value;
    if (kind === 'retrieved') {
      retrieved = value.slice(0, 10);
      continue;
    }
    const id = row.item?.value;
    if (!id?.startsWith(ENTITY)) fail(`${file}: a row without an item: ${JSON.stringify(row)}`);
    if (!items.has(id)) items.set(id, { id, codes: new Set(), label: null, statements: new Map() });
    const item = items.get(id);
    if (kind === 'code') {
      const code = /^(HIP|HD) ?(\d+)$/.exec(value);
      if (code && RANKS[row.rank?.value] > 0) item.codes.add(`${code[1]} ${Number(code[2])}`);
    } else if (kind === 'label') {
      item.label = value;
    } else if (kind === 'ra' || kind === 'dec' || kind === 'magnitude') {
      const key = row.statement.value;
      if (!item.statements.has(key)) {
        const rank = RANKS[row.rank?.value];
        if (rank === undefined) fail(`${file}: unknown rank in ${JSON.stringify(row)}`);
        item.statements.set(key, {
          id: key,
          kind,
          rank,
          amount: value,
          unit: row.unit?.value ?? null,
          lower: row.lower?.value ?? null,
          upper: row.upper?.value ?? null,
          qualifiers: [],
        });
      }
      const statement = item.statements.get(key);
      const qualifier = row.qualifier?.value;
      const qualifierValue = row.qualifierValue?.value;
      if (
        qualifier &&
        !statement.qualifiers.some((q) => q.property === qualifier && q.value === qualifierValue)
      ) {
        statement.qualifiers.push({ property: qualifier, value: qualifierValue });
      }
    } else {
      fail(`${file}: unknown row kind ${kind}`);
    }
  }
  if (!retrieved) fail(`${file}: no retrieval time`);
  return { retrieved, items };
}

const qualifierValues = (statement, property) =>
  statement.qualifiers.filter((q) => q.property === property).map((q) => q.value);
const decimals = (amount) => (amount.split('.')[1] ?? '').length;
const boundsWidth = (statement) =>
  statement.lower !== null && statement.upper !== null
    ? Number(statement.upper) - Number(statement.lower)
    : Infinity;

// One statement out of several: preferred rank before normal, then (positions only) an explicit
// J2000 epoch, then the narrowest stated uncertainty, then the most decimals, then the statement id.
function pick(statements, explicitEpoch = () => 0) {
  const order = (a, b) =>
    b.rank - a.rank ||
    explicitEpoch(b) - explicitEpoch(a) ||
    boundsWidth(a) - boundsWidth(b) ||
    decimals(b.amount) - decimals(a.amount) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return statements.toSorted(order)[0] ?? null;
}

const usable = (statement, kind, unit) =>
  statement.kind === kind &&
  statement.rank > 0 &&
  statement.unit === unit &&
  Number.isFinite(Number(statement.amount));

// Right ascension or declination in degrees, J2000. Wikidata gives the epoch qualifier on very few
// of these statements; one without it is taken as J2000 (the cross-check against the IAU-CSN J2000
// columns bounds the error), and one with any other epoch is skipped.
function positionStatement(item, kind) {
  const candidates = [...item.statements.values()].filter(
    (s) => usable(s, kind, DEGREE) && qualifierValues(s, EPOCH).every((epoch) => epoch === J2000),
  );
  return pick(candidates, (s) => (qualifierValues(s, EPOCH).length > 0 ? 1 : 0));
}

// The Johnson V magnitude: a statement whose only filter is the V band. A variable star keeps the
// one value Wikidata states for V; its V-max statements are another filter and its bounds are the
// uncertainty, so neither is used.
function magnitudeStatement(item) {
  return pick(
    [...item.statements.values()].filter((s) => {
      const filters = qualifierValues(s, FILTER);
      return usable(s, 'magnitude', UNITLESS) && filters.length === 1 && filters[0] === V_BAND;
    }),
  );
}

const qNumber = (item) => Number(item.id.slice(ENTITY.length + 1));

// The item of a star holds its HIP or HD code and a usable position and V magnitude. Among such
// items: one with both codes, then one with the HIP code (the number the list keeps), then the
// oldest (lowest Q number); the newer ones are mostly components or duplicates of the main item.
function matchStar(star, items) {
  const hip = `HIP ${star.hip}`;
  const hd = `HD ${star.hd}`;
  const candidates = [];
  for (const item of items.values()) {
    const codeRank = (item.codes.has(hip) ? 2 : 0) + (item.codes.has(hd) ? 1 : 0);
    if (codeRank === 0) continue;
    const ra = positionStatement(item, 'ra');
    const dec = positionStatement(item, 'dec');
    const magnitude = magnitudeStatement(item);
    candidates.push({ item, codeRank, ra, dec, magnitude });
  }
  const match = candidates
    .filter((c) => c.ra && c.dec && c.magnitude)
    .sort((a, b) => b.codeRank - a.codeRank || qNumber(a.item) - qNumber(b.item))[0];
  return { candidates, match };
}

function slug(name) {
  const id = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!id) fail(`no id for "${name}"`);
  return id;
}

// Rounded to `digits` decimals; -0 becomes 0.
const round = (value, digits) => Number(value.toFixed(digits)) || 0;

function separationDeg(a, b) {
  const rad = Math.PI / 180;
  const s =
    Math.sin(((b.decDeg - a.decDeg) * rad) / 2) ** 2 +
    Math.cos(a.decDeg * rad) *
      Math.cos(b.decDeg * rad) *
      Math.sin(((b.raDeg - a.raDeg) * rad) / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(s)))) / rad;
}

const byBrightness = (a, b) => a.vmag - b.vmag || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// Breaks `text` at spaces into lines of at most `width` characters.
function wrap(text, width) {
  const lines = [];
  for (const word of text.split(' ')) {
    if (lines.length > 0 && lines.at(-1).length + 1 + word.length <= width)
      lines[lines.length - 1] += ` ${word}`;
    else lines.push(word);
  }
  return lines;
}

function listText(stars, updated, retrieved, leftOut) {
  const header = [
    'Generated by scripts/bright-stars.mjs from the two sources below. Do not edit by hand.',
    '',
    'IAU-named stars that Wikidata gives a Johnson V magnitude of 3.0 or brighter, brightest first;',
    `a star within ${MERGE_DEG} deg of a brighter one is left out.`,
    ...wrap(
      `Left out although the IAU catalogue gives them V ${LIST_MAG_LIMIT.toFixed(1)} or brighter: ${leftOut
        .map(([star, , short]) => `${star.name} (${short})`)
        .join(', ')}.`,
      96,
    ),
    `Names: IAU Working Group on Star Names (WGSN), IAU Catalog of Star Names updated ${updated},`,
    'https://www.pas.rochester.edu/~emamajek/WGSN/IAU-CSN.txt. The WGSN states that its star names',
    'are free to use, not subject to copyright and in the public domain:',
    'https://exopla.net/star-names/modern-iau-star-names/',
    `Positions (J2000) and V magnitudes: Wikidata, retrieved ${retrieved} from`,
    "https://query.wikidata.org/sparql. Wikidata's structured data is released under CC0 1.0 (public",
    'domain): https://www.wikidata.org/wiki/Wikidata:Licensing',
  ];
  const entries = stars.map(
    (star) => `  {
    id: ${JSON.stringify(star.id)},
    name: ${JSON.stringify(star.name)},
    hip: ${star.hip},
    raDeg: ${star.raDeg},
    decDeg: ${star.decDeg},
    vmag: ${star.vmag},
  },`,
  );
  return `${header.map((line) => `// ${line}`.trimEnd()).join('\n')}

/** One bright star: IAU name, J2000 position and Johnson V magnitude. */
export interface BrightStar {
  /** Lowercase ASCII slug of the name; mark ids are \`star-\${id}\`. */
  id: string;
  /** IAU WGSN proper name, for example 'Sirius'. */
  name: string;
  /** Hipparcos catalogue number. */
  hip: number;
  /** Right ascension, J2000 (ICRS), degrees [0, 360). */
  raDeg: number;
  /** Declination, J2000 (ICRS), degrees [-90, 90]. */
  decDeg: number;
  /** Apparent visual magnitude, Johnson V (smaller is brighter). */
  vmag: number;
}

export const BRIGHT_STARS: readonly BrightStar[] = [
${entries.join('\n')}
];
`;
}

const fixed = (value, digits, width) => value.toFixed(digits).padStart(width);

// One line per kept star: both sources side by side, their separation and magnitude difference.
function crossCheckLine(star) {
  const csn = star.catalogue;
  const sep = separationDeg(star, csn);
  const dV = round(star.vmag - csn.mag, 2);
  const flag =
    sep > CHECK_DEG || Math.abs(dV) > CHECK_MAG ? '  <-- beyond 0.01 deg or 0.1 mag' : '';
  return [
    star.name.padEnd(18),
    star.item.id.slice(ENTITY.length).padEnd(10),
    `${fixed(star.raDeg, 6, 11)} ${fixed(star.decDeg, 6, 10)} ${fixed(star.vmag, 2, 5)}`,
    `${fixed(csn.raDeg, 6, 11)} ${fixed(csn.decDeg, 6, 10)} ${fixed(csn.mag, 2, 5)}`,
    `${fixed(sep, 4, 7)} ${fixed(dV, 2, 5)}${flag}`,
  ].join('  ');
}

async function build(catalogueFile, wikidataFile, outFile = listPath) {
  const catalogue = readCatalogue(catalogueFile);
  const { retrieved, items } = readWikidata(wikidataFile);
  const left = []; // [IAU-CSN star, reason]
  const matched = [];
  for (const star of queryStars(catalogue)) {
    const { candidates, match } = matchStar(star, items);
    if (match) {
      matched.push({ star, ...match });
    } else {
      const seen = candidates.map((c) => c.item.id.slice(ENTITY.length)).join(', ');
      const missing = [
        candidates.some((c) => c.ra && c.dec) ? null : 'J2000 position',
        candidates.some((c) => c.magnitude) ? null : 'V magnitude',
      ].filter(Boolean);
      left.push([
        star,
        seen
          ? `no usable J2000 position and V magnitude in Wikidata (items ${seen})`
          : 'no Wikidata item with its HIP or HD code',
        seen
          ? `no ${missing.join(' or ') || 'usable J2000 position and V magnitude'} in Wikidata`
          : 'no Wikidata item',
      ]);
    }
  }
  const users = Map.groupBy(matched, (m) => m.item.id);
  const stars = [];
  for (const m of matched) {
    const sharing = users.get(m.item.id);
    if (sharing.length > 1) {
      const others = sharing.filter((other) => other !== m).map((other) => other.star.name);
      left.push([
        m.star,
        `same Wikidata item ${m.item.id.slice(ENTITY.length)} as ${others}`,
        `same Wikidata item as ${others}`,
      ]);
      continue;
    }
    const raDeg = round(((Number(m.ra.amount) % 360) + 360) % 360, 6) % 360;
    const decDeg = round(Number(m.dec.amount), 6);
    if (Math.abs(decDeg) > 90) fail(`${m.star.name}: declination ${decDeg} out of range`);
    const name = m.star.name;
    const entry = { id: slug(name), name, hip: m.star.hip, raDeg, decDeg, item: m.item };
    stars.push({ ...entry, vmag: round(Number(m.magnitude.amount), 2), catalogue: m.star });
  }
  stars.sort(byBrightness);
  const kept = [];
  for (const star of stars) {
    const near = kept.find((brighter) => separationDeg(star, brighter) < MERGE_DEG);
    if (star.vmag > LIST_MAG_LIMIT) {
      left.push([star.catalogue, `Wikidata gives V ${star.vmag}`, `Wikidata V ${star.vmag}`]);
    } else if (near) {
      const reason = `within ${MERGE_DEG} deg of brighter ${near.name}`;
      left.push([star.catalogue, reason, `within ${MERGE_DEG} deg of ${near.name}`]);
    } else kept.push(star);
  }
  const ids = new Set(kept.map((star) => star.id));
  if (ids.size !== kept.length) fail('two stars share an id');

  const leftOut = left
    .filter(([star]) => star.mag <= LIST_MAG_LIMIT)
    .toSorted((a, b) => a[0].mag - b[0].mag);
  const text = listText(kept, catalogue.updated, retrieved, leftOut);
  const options = (await resolveConfig(listPath)) ?? {};
  fs.writeFileSync(outFile, await format(text, { ...options, filepath: listPath }));

  const out = [
    `IAU-CSN updated ${catalogue.updated}; Wikidata retrieved ${retrieved}.`,
    `${queryStars(catalogue).length} IAU-CSN stars at V <= ${QUERY_MAG_LIMIT} queried; ${kept.length} kept.`,
    '',
    'Kept stars, Wikidata (shipped) then IAU-CSN (check only): RA, Dec (J2000 deg), V; separation',
    '(deg) and V difference (Wikidata - IAU-CSN).',
    ...kept.map(crossCheckLine),
    '',
    `IAU-CSN stars at V <= ${QUERY_MAG_LIMIT} not kept:`,
    ...left
      .toSorted((a, b) => a[0].mag - b[0].mag)
      .map(
        ([star, reason]) => `${star.name.padEnd(18)} IAU-CSN V ${fixed(star.mag, 2, 5)}  ${reason}`,
      ),
  ];
  process.stdout.write(`${out.join('\n')}\n`);
}

function query(catalogueFile) {
  process.stdout.write(queryText(queryStars(readCatalogue(catalogueFile))));
}

const [command, ...args] = process.argv.slice(2);
const commands = {
  query: () => query(args[0]),
  build: () => build(args[0], args[1], args[2]),
};
try {
  if (!Object.hasOwn(commands, command)) fail(USAGE);
  await commands[command]();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

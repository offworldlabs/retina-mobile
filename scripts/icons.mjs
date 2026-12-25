// Builds every app icon and splash image from one SVG, assets/icon/retina-icon.svg.
//
//   node scripts/icons.mjs
//
// Writes assets/retina.icon (the iOS Icon Composer folder) and, in assets/images, icon.png, the
// Android adaptive layers, the light and dark splash images and the Android notification icon.
// Needs rsvg-convert (librsvg) and magick (ImageMagick 7) on PATH. The same source and tools give
// the same bytes, so a rerun leaves git clean.
//
// The source: a 1024 x 1024 viewBox whose drawing sits in top-level groups.
//   <g id="background">  full bleed, one flat colour: data-light, data-dark
//   <g id="glyph-...">   one or more, bottom first, each drawn in one colour (its data-light) with
//                        data-dark, data-splash-light and data-splash-dark for the other looks
// On Android the glyphs stay inside the adaptive icon's safe zone, a circle of radius 66/108 x 512
// around the centre. data-icon-scale on <svg> enlarges them in the iOS icon and icon.png, which
// have no such zone. A group's opacity is kept everywhere; in the iOS icon it becomes the layer's.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(root, 'assets', 'icon', 'retina-icon.svg');
const imagesDir = path.join(root, 'assets', 'images');
const iconComposerDir = path.join(root, 'assets', 'retina.icon');

const SIZE = 1024;
// expo-notifications wants a 96 x 96 white icon: 24 dp at xxxhdpi, drawn inside the 20 dp centre.
const NOTIFICATION_SIZE = 96;
const NOTIFICATION_CONTENT = 80;

const TOOLS = [
  { command: 'rsvg-convert', args: ['--version'], install: 'librsvg (brew install librsvg)' },
  { command: 'magick', args: ['-version'], install: 'ImageMagick 7 (brew install imagemagick)' },
];
// Elements allowed next to the groups. Only defs and style reach the rendered files.
const PASSIVE_ELEMENTS = new Set(['title', 'desc', 'metadata']);
const SHARED_ELEMENTS = new Set(['defs', 'style']);
const GLYPH_ATTRIBUTES = ['data-light', 'data-dark', 'data-splash-light', 'data-splash-dark'];
const BACKGROUND_ATTRIBUTES = ['data-light', 'data-dark'];

// Comments, declarations and CDATA, or a tag: [1] "/" when closing, [2] name, [3] attributes,
// [4] "/" when self-closing.
const TOKEN =
  /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const COLOUR_ATTRIBUTE = /(\s(?:fill|stroke|stop-color)\s*=\s*)(?:"([^"]*)"|'([^']*)')/g;
const STYLE_ATTRIBUTE = /(\sstyle\s*=\s*)(?:"([^"]*)"|'([^']*)')/g;
const COLOUR_PROPERTY = /((?:^|;)\s*(?:fill|stroke|stop-color)\s*:\s*)([^;]+)/g;
const HEX_COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/;

function fail(message) {
  throw new Error(message);
}

function checkTools() {
  for (const { command, args, install } of TOOLS) {
    const result = spawnSync(command, args, { stdio: 'ignore' });
    if (result.error?.code === 'ENOENT') fail(`${command} not found on PATH: install ${install}`);
    if (result.error) fail(`${command}: ${result.error.message}`);
  }
}

function run(command, args, input) {
  const result = spawnSync(command, args, { input, maxBuffer: 256 * 1024 * 1024 });
  if (result.error) fail(`${command}: ${result.error.message}`);
  if (result.status !== 0) {
    process.stderr.write(result.stderr ?? '');
    fail(`${command} exited with ${result.status ?? result.signal}`);
  }
  return result.stdout;
}

function parseAttributes(text) {
  const attributes = {};
  for (const [, name, double, single] of text.matchAll(ATTRIBUTE)) {
    attributes[name] = double ?? single;
  }
  return attributes;
}

function normaliseColour(value) {
  const colour = value.trim().toLowerCase();
  if (!HEX_COLOUR.test(colour)) return colour;
  return colour.length === 4 ? `#${[...colour.slice(1)].map((c) => c + c).join('')}` : colour;
}

function readColour(element, name) {
  const value = element.attributes[name];
  if (value === undefined) fail(`<g id="${element.id}"> needs ${name}`);
  const colour = normaliseColour(value);
  if (!HEX_COLOUR.test(colour))
    fail(`<g id="${element.id}"> ${name}="${value}" is not a #hex colour`);
  return colour;
}

/** The root start tag and its top-level elements, each with its source text. */
function parseSource(svg) {
  let rootTag;
  let depth = 0;
  let open;
  const elements = [];
  for (const match of svg.matchAll(TOKEN)) {
    const [token, closing, name, attributeText, selfClosing] = match;
    if (!name) continue;
    if (closing) {
      depth -= 1;
      if (depth === 1 && open) {
        elements.push({ ...open, text: svg.slice(open.start, match.index + token.length) });
        open = undefined;
      }
      if (depth === 0) break;
    } else if (depth === 0) {
      if (name !== 'svg') fail(`expected <svg> at the top, found <${name}>`);
      rootTag = { text: token, attributes: parseAttributes(attributeText) };
      depth = 1;
    } else if (depth === 1 && selfClosing) {
      elements.push({
        name,
        startTag: token,
        attributes: parseAttributes(attributeText),
        text: token,
      });
    } else {
      if (depth === 1) {
        open = {
          name,
          startTag: token,
          attributes: parseAttributes(attributeText),
          start: match.index,
        };
      }
      if (!selfClosing) depth += 1;
    }
  }
  if (!rootTag || depth !== 0) fail('the source is not a complete <svg> document');
  return { rootTag, elements };
}

function loadSource() {
  const { rootTag, elements } = parseSource(fs.readFileSync(sourcePath, 'utf8'));
  const viewBox = (rootTag.attributes.viewBox ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (viewBox.join(' ') !== `0 0 ${SIZE} ${SIZE}`)
    fail(`<svg> needs viewBox="0 0 ${SIZE} ${SIZE}"`);
  const iconScale = Number(rootTag.attributes['data-icon-scale'] ?? 1);
  if (!(iconScale > 0)) fail('data-icon-scale on <svg> must be a positive number');

  let background;
  const glyphs = [];
  const shared = [];
  for (const element of elements) {
    const id = element.attributes.id ?? '';
    if (PASSIVE_ELEMENTS.has(element.name)) continue;
    if (SHARED_ELEMENTS.has(element.name)) {
      shared.push(element.text);
    } else if (element.name === 'g' && id === 'background' && !background) {
      background = { ...element, id };
      background.light = readColour(background, 'data-light');
      background.dark = readColour(background, 'data-dark');
    } else if (element.name === 'g' && id.startsWith('glyph-') && /^[\w-]+$/.test(id)) {
      const glyph = { ...element, id };
      glyph.light = readColour(glyph, 'data-light');
      glyph.dark = readColour(glyph, 'data-dark');
      glyph['splash-light'] = readColour(glyph, 'data-splash-light');
      glyph['splash-dark'] = readColour(glyph, 'data-splash-dark');
      const opacity = glyph.attributes.opacity;
      if (opacity !== undefined && !(Number(opacity) >= 0 && Number(opacity) <= 1)) {
        fail(`<g id="${id}"> opacity="${opacity}" must be between 0 and 1`);
      }
      glyph.opacity = opacity === undefined ? undefined : Number(opacity);
      glyphs.push(glyph);
    } else {
      fail(
        `<${element.name}${id ? ` id="${id}"` : ''}> at the top level: draw everything inside ` +
          '<g id="background"> or a <g id="glyph-...">',
      );
    }
  }
  if (!background) fail(`<g id="background"> is missing (${BACKGROUND_ATTRIBUTES.join(', ')})`);
  if (glyphs.length === 0) fail(`no <g id="glyph-..."> group (${GLYPH_ATTRIBUTES.join(', ')})`);
  for (const group of [background, ...glyphs]) {
    if (recolour(group.text, group.light, group.light).count === 0) {
      fail(`<g id="${group.id}">: no fill or stroke uses its data-light ${group.light}`);
    }
  }
  const rootStart = rootTag.text.replace(/\s+data-[\w-]+\s*=\s*(?:"[^"]*"|'[^']*')/g, '');
  return { rootStart, shared, background, glyphs, iconScale };
}

/** Swaps every fill, stroke and stop-color equal to `from` for `to`. */
function recolour(markup, from, to) {
  let count = 0;
  const swap = (value) => {
    if (normaliseColour(value) !== from) return value;
    count += 1;
    return to;
  };
  const text = markup
    .replace(
      COLOUR_ATTRIBUTE,
      (_, prefix, double, single) => `${prefix}"${swap(double ?? single)}"`,
    )
    .replace(STYLE_ATTRIBUTE, (_, prefix, double, single) => {
      const style = (double ?? single).replace(
        COLOUR_PROPERTY,
        (__, key, value) => key + swap(value),
      );
      return `${prefix}"${style}"`;
    });
  return { text, count };
}

/** One group's markup in a look: 'light' as drawn, 'mono' all white, or a data-* colour name. */
function groupMarkup(group, look, { keepOpacity = true } = {}) {
  let startTag = group.startTag.replace(/\s+data-[\w-]+\s*=\s*(?:"[^"]*"|'[^']*')/g, '');
  if (!keepOpacity) startTag = startTag.replace(/\s+opacity\s*=\s*(?:"[^"]*"|'[^']*')/, '');
  const markup = startTag + group.text.slice(group.startTag.length);
  const colour = look === 'mono' ? '#ffffff' : (group[look] ?? group.light);
  return recolour(markup, group.light, colour).text;
}

function svgDocument(source, body) {
  return [source.rootStart, ...source.shared, ...body, '</svg>', ''].join('\n');
}

function glyphsMarkup(source, look, scale = 1) {
  const markup = source.glyphs.map((glyph) => groupMarkup(glyph, look));
  if (scale === 1) return markup;
  const c = SIZE / 2;
  return [
    `<g transform="translate(${c} ${c}) scale(${scale}) translate(${-c} ${-c})">`,
    ...markup,
    '</g>',
  ];
}

function rasterise(svg) {
  return run('rsvg-convert', ['--width', `${SIZE}`, '--height', `${SIZE}`, '--format', 'png'], svg);
}

/** Writes a PNG through magick with no timestamps or other metadata, so the bytes repeat. */
function writePng(name, png, operations, format) {
  const file = path.join(imagesDir, name);
  const args = ['png:-', ...operations, '-strip', '-define', 'png:exclude-chunks=date,time'];
  run('magick', [...args, `${format}:${file}`], png);
  console.log(`wrote ${path.relative(root, file)}`);
}

function writeOpaque(name, svg, background) {
  const flatten = ['-background', background, '-alpha', 'remove', '-alpha', 'off'];
  writePng(name, rasterise(svg), flatten, 'PNG24');
}

function writeTransparent(name, svg, operations = []) {
  writePng(name, rasterise(svg), operations, 'PNG32');
}

function srgb(hex) {
  const channels = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(5));
  return `srgb:${channels.join(',')},1.00000`;
}

/**
 * The Icon Composer folder: the background is the fill, each glyph group a layer, top first. A
 * layer keeps its drawn colour in the default look and takes data-dark in the dark one; iOS
 * derives the tinted and clear looks.
 */
function writeIconComposer(source) {
  fs.rmSync(iconComposerDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(iconComposerDir, 'Assets'), { recursive: true });
  const layers = source.glyphs.toReversed().map((glyph) => {
    const svg = svgDocument(source, [groupMarkup(glyph, 'light', { keepOpacity: false })]);
    fs.writeFileSync(path.join(iconComposerDir, 'Assets', `${glyph.id}.svg`), svg);
    return {
      'fill-specializations': [{ appearance: 'dark', value: { solid: srgb(glyph.dark) } }],
      'image-name': `${glyph.id}.svg`,
      name: glyph.id,
      ...(glyph.opacity !== undefined && { opacity: glyph.opacity }),
    };
  });
  const icon = {
    // A dark entry alone is ignored, so the default fill is listed too.
    'fill-specializations': [
      { value: { solid: srgb(source.background.light) } },
      { appearance: 'dark', value: { solid: srgb(source.background.dark) } },
    ],
    groups: [
      {
        layers,
        position: { scale: source.iconScale, 'translation-in-points': [0, 0] },
        shadow: { kind: 'neutral', opacity: 0.5 },
        translucency: { enabled: false, value: 0.5 },
      },
    ],
    'supported-platforms': { squares: 'shared' },
  };
  fs.writeFileSync(path.join(iconComposerDir, 'icon.json'), `${JSON.stringify(icon, null, 2)}\n`);
  console.log(`wrote ${path.relative(root, iconComposerDir)}`);
}

function main() {
  checkTools();
  const source = loadSource();
  const { background } = source;
  const glyphs = (look) => svgDocument(source, glyphsMarkup(source, look));

  writeIconComposer(source);
  // Android 7 and older launchers, and anything else that wants one flat square.
  const flat = [
    groupMarkup(background, 'light'),
    ...glyphsMarkup(source, 'light', source.iconScale),
  ];
  writeOpaque('icon.png', svgDocument(source, flat), background.light);
  writeTransparent('android-icon-foreground.png', glyphs('light'));
  writeOpaque(
    'android-icon-background.png',
    svgDocument(source, [groupMarkup(background, 'light')]),
    background.light,
  );
  writeTransparent('android-icon-monochrome.png', glyphs('mono'));
  writeTransparent('splash-icon.png', glyphs('splash-light'));
  writeTransparent('splash-icon-dark.png', glyphs('splash-dark'));
  const n = NOTIFICATION_SIZE;
  writeTransparent('notification-icon.png', glyphs('mono'), [
    ...['-trim', '+repage', '-filter', 'Lanczos'],
    ...['-resize', `${NOTIFICATION_CONTENT}x${NOTIFICATION_CONTENT}`],
    ...['-background', 'none', '-gravity', 'center', '-extent', `${n}x${n}`],
  ]);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

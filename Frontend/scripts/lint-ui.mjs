import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODULES_DIR = path.resolve(__dirname, '../src/modules');
const BASELINE_PATH = path.resolve(__dirname, 'lint-ui-baseline.json');

const SKIP_HEX_FILE = /imprimir|pdf|label|etiqueta|printHelpers|barcode|constantes/i;
const SKIP_OVERLAY_FILE = /(?:^|\/)(?:Drawer|Modal)\.tsx$/;

const RULES = [
  {
    id: 'offPaletteTailwind',
    label: 'Cores fora da paleta HSL Zinc (indigo/violet/blue/etc.)',
    regex: /\b(?:indigo|violet|purple|pink|cyan|teal|fuchsia|lime|orange|blue)-\d{2,3}\b/g,
    skip: () => false,
  },
  {
    id: 'hexLiteral',
    label: 'Hex literais (#RRGGBB) fora de impressão/etiquetas',
    regex: /#[0-9a-fA-F]{6}\b/g,
    skip: (relPath) => SKIP_HEX_FILE.test(relPath),
  },
  {
    id: 'microText',
    label: 'Texto menor que 11px (text-[9px]/text-[10px])',
    regex: /text-\[(?:9|10)px\]/g,
    skip: () => false,
  },
  {
    id: 'nativeDialog',
    label: 'Diálogos bloqueantes nativos alert()/confirm()',
    regex: /\b(?:window\.)?(?:alert|confirm)\(/g,
    skip: () => false,
  },
  {
    id: 'customOverlay',
    label: 'Overlays customizados (fixed inset-0) fora de Drawer/Modal',
    regex: /fixed inset-0/g,
    skip: (relPath) => SKIP_OVERLAY_FILE.test(relPath),
  },
];

async function walkTs(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      files.push(...await walkTs(full));
    } else if (ent.isFile() && /\.(?:ts|tsx)$/.test(ent.name)) {
      files.push(full);
    }
  }
  return files;
}

async function scanCounts() {
  const files = await walkTs(MODULES_DIR);
  const counts = {};

  for (const full of files) {
    const rel = path.relative(MODULES_DIR, full).split(path.sep).join('/');
    const mod = rel.split('/')[0] || 'outros';
    const content = await fs.readFile(full, 'utf8');

    if (!counts[mod]) {
      counts[mod] = Object.fromEntries(RULES.map((r) => [r.id, 0]));
    }

    for (const rule of RULES) {
      if (rule.skip(rel)) continue;
      const matches = content.match(rule.regex);
      if (matches?.length) {
        counts[mod][rule.id] += matches.length;
      }
    }
  }

  return Object.fromEntries(
    Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)),
  );
}

async function main() {
  const updateBaseline = process.argv.includes('--update-baseline');
  const showReport = process.argv.includes('--report');
  const actual = await scanCounts();

  if (updateBaseline) {
    await fs.writeFile(BASELINE_PATH, `${JSON.stringify(actual, null, 2)}\n`, 'utf8');
    console.log(`Baseline UI salvo em ${path.relative(process.cwd(), BASELINE_PATH)}`);
    return;
  }

  let baseline = {};
  try {
    baseline = JSON.parse(await fs.readFile(BASELINE_PATH, 'utf8'));
  } catch {
    console.error('Baseline não encontrado. Rode `npm run lint:ui -- --update-baseline`.');
    process.exit(1);
  }

  const failures = [];
  const improvements = [];

  for (const [mod, rulesMap] of Object.entries(actual)) {
    for (const rule of RULES) {
      const val = rulesMap[rule.id] ?? 0;
      const max = baseline?.[mod]?.[rule.id] ?? 0;
      if (val > max) {
        failures.push(`${mod} -> ${rule.id}: ${val} (máximo permitido: ${max}) [${rule.label}]`);
      } else if (val < max) {
        improvements.push(`${mod} -> ${rule.id}: ${val} (era ${max})`);
      }
    }
  }

  if (showReport) {
    console.log('Resumo lint-ui por módulo:', JSON.stringify(actual, null, 2));
  }
  if (improvements.length > 0) {
    console.log(`Reduções obtidas (${improvements.length}):`);
    for (const imp of improvements) console.log(`  - ${imp}`);
  }
  if (failures.length > 0) {
    console.error('Regressão de tokens/padrões visuais detectada:');
    for (const f of failures) console.error(`  x ${f}`);
    process.exit(1);
  }
  console.log('lint-ui: sem novas violações visuais.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

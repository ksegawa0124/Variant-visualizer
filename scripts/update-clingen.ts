/**
 * ClinGen の Dosage Sensitivity の一覧を取得し、アプリに同梱する JSON を作り直す。
 *
 *   npm run update-clingen
 *
 * - src/data/clingen-dosage.json  … 遺伝子ごとの HI / TS スコア（GRCh38 の一覧から）
 * - src/data/clingen-regions.json … 領域（反復性 CNV・症候群領域など）の HI / TS スコアと座標（GRCh38 / GRCh37）
 *
 * ClinGen のサーバーは CORS を許可していないため、ブラウザから直接は取得できない。
 * そのため、これらの一覧をあらかじめ取り込んでおき、ビルドに含めている。
 * ClinGen のキュレーションは CC0 1.0 で公開されている。
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FTP = 'https://ftp.clinicalgenome.org';
const GENE_SOURCE = `${FTP}/ClinGen_gene_curation_list_GRCh38.tsv`;
const REGION_SOURCE = {
  GRCh38: `${FTP}/ClinGen_region_curation_list_GRCh38.tsv`,
  GRCh37: `${FTP}/ClinGen_region_curation_list_GRCh37.tsv`,
} as const;

const GENE_OUT = fileURLToPath(new URL('../src/data/clingen-dosage.json', import.meta.url));
const REGION_OUT = fileURLToPath(new URL('../src/data/clingen-regions.json', import.meta.url));

const MONTHS: Record<string, string> = {
  Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
  Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12',
};

/** "Not yet evaluated" は null、それ以外はファイルの値そのまま */
function score(v: string | undefined): string | null {
  const s = (v ?? '').trim();
  return s === '' || /not yet evaluated/i.test(s) ? null : s;
}

interface Tsv {
  date: string;
  header: string[];
  rows: string[][];
}

/**
 * ClinGen の TSV を読む。先頭の "#" 行に日付（例: "#25 Nov,2026"）と、
 * headerPrefix で始まる列名の行がある。
 */
async function fetchTsv(url: string, headerPrefix: string): Promise<Tsv> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const text = await res.text();

  let date = '';
  let header: string[] | null = null;
  const rows: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith('#')) {
      const m = /^#(\d{1,2}) (\w{3}),\s*(\d{4})$/.exec(line.trim());
      if (m && MONTHS[m[2]]) date = `${m[3]}-${MONTHS[m[2]]}-${m[1].padStart(2, '0')}`;
      if (line.startsWith(headerPrefix)) header = line.slice(1).split('\t');
      continue;
    }
    if (!header) throw new Error(`${url}: ヘッダ行（${headerPrefix} ...）が見つかりません`);
    rows.push(line.split('\t'));
  }
  if (!header) throw new Error(`${url}: ヘッダ行（${headerPrefix} ...）が見つかりません`);
  if (!date) throw new Error(`${url}: ファイルの日付を読み取れませんでした`);
  return { date, header, rows };
}

function column(tsv: Tsv, name: string): (row: string[]) => string {
  const i = tsv.header.indexOf(name);
  if (i < 0) throw new Error(`列 "${name}" がありません。形式が変わった可能性があります`);
  return (row) => (row[i] ?? '').trim();
}

async function updateGenes(): Promise<void> {
  const tsv = await fetchTsv(GENE_SOURCE, '#Gene Symbol');
  const symbol = column(tsv, 'Gene Symbol');
  const hi = column(tsv, 'Haploinsufficiency Score');
  const ts = column(tsv, 'Triplosensitivity Score');

  const genes: Record<string, [string | null, string | null]> = {};
  for (const row of tsv.rows) {
    const s = symbol(row);
    if (s) genes[s] = [score(hi(row)), score(ts(row))];
  }
  const count = Object.keys(genes).length;
  if (count < 1000) throw new Error(`遺伝子が ${count} 件しかありません。形式が変わった可能性があります`);

  writeFileSync(GENE_OUT, JSON.stringify({ source: GENE_SOURCE, date: tsv.date, genes }) + '\n');
  console.log(`${GENE_OUT}: ${count} 遺伝子（${tsv.date} 時点）`);
}

/**
 * 領域 1 件。座標は ClinGen の "chr15:75822912-77858909"（1-based・両端を含む）を
 * アプリ内部と同じ 0-based・半開区間 [start, end) に直して持つ。
 */
type RegionRow = {
  id: string;
  name: string;
  cytoband: string;
  chrom: string;
  start: number;
  end: number;
  hi: string | null;
  ts: string | null;
  hiDisease: string;
  tsDisease: string;
  evaluated: string;
};

const LOCATION = /^(chr(?:\d{1,2}|X|Y)):(\d+)-(\d+)$/;

async function fetchRegions(url: string): Promise<{ date: string; regions: RegionRow[]; skipped: string[] }> {
  const tsv = await fetchTsv(url, '#ISCA ID');
  const id = column(tsv, 'ISCA ID');
  const name = column(tsv, 'ISCA Region Name');
  const band = column(tsv, 'cytoBand');
  const loc = column(tsv, 'Genomic Location');
  const hi = column(tsv, 'Haploinsufficiency Score');
  const ts = column(tsv, 'Triplosensitivity Score');
  const hiDisease = column(tsv, 'Haploinsufficiency Disease ID');
  const tsDisease = column(tsv, 'Triplosensitivity Disease ID');
  const evaluated = column(tsv, 'Date Last Evaluated');

  const regions: RegionRow[] = [];
  const skipped: string[] = [];
  for (const row of tsv.rows) {
    const m = LOCATION.exec(loc(row).replace(/,/g, ''));
    if (!m) {
      // 座標が未確定（"tbd"）の領域は照合できないので除く
      skipped.push(`${id(row)} ${loc(row) || '(空)'}`);
      continue;
    }
    const start = parseInt(m[2], 10) - 1;
    const end = parseInt(m[3], 10);
    if (end <= start) {
      skipped.push(`${id(row)} ${loc(row)}`);
      continue;
    }
    regions.push({
      id: id(row),
      name: name(row),
      cytoband: band(row),
      chrom: m[1],
      start,
      end,
      hi: score(hi(row)),
      ts: score(ts(row)),
      hiDisease: hiDisease(row),
      tsDisease: tsDisease(row),
      evaluated: evaluated(row),
    });
  }
  if (regions.length < 200) {
    throw new Error(`${url}: 領域が ${regions.length} 件しかありません。形式が変わった可能性があります`);
  }
  regions.sort((a, b) => a.chrom.localeCompare(b.chrom) || a.start - b.start);
  return { date: tsv.date, regions, skipped };
}

async function updateRegions(): Promise<void> {
  const out: Record<string, { source: string; date: string; regions: RegionRow[] }> = {};
  for (const [assembly, url] of Object.entries(REGION_SOURCE)) {
    const { date, regions, skipped } = await fetchRegions(url);
    out[assembly] = { source: url, date, regions };
    console.log(`  ${assembly}: ${regions.length} 領域（${date} 時点）` +
      (skipped.length ? `、座標未確定で除外 ${skipped.length} 件: ${skipped.join(', ')}` : ''));
  }
  writeFileSync(REGION_OUT, JSON.stringify(out) + '\n');
  console.log(`${REGION_OUT}: 書き出しました`);
}

async function main() {
  await updateGenes();
  await updateRegions();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

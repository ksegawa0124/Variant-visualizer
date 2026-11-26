/**
 * ClinGen の Dosage Sensitivity の一覧（遺伝子ごとの HI / TS スコア）を取得し、
 * アプリに同梱する src/data/clingen-dosage.json を作り直す。
 *
 *   npm run update-clingen
 *
 * ClinGen のサーバーは CORS を許可していないため、ブラウザから直接は取得できない。
 * そのため、この一覧をあらかじめ取り込んでおき、ビルドに含めている。
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SOURCE = 'https://ftp.clinicalgenome.org/ClinGen_gene_curation_list_GRCh38.tsv';
const OUT = fileURLToPath(new URL('../src/data/clingen-dosage.json', import.meta.url));

const MONTHS: Record<string, string> = {
  Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
  Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12',
};

/** "Not yet evaluated" は null、それ以外はファイルの値そのまま */
function score(v: string | undefined): string | null {
  const s = (v ?? '').trim();
  return s === '' || /not yet evaluated/i.test(s) ? null : s;
}

async function main() {
  const res = await fetch(SOURCE);
  if (!res.ok) throw new Error(`${SOURCE}: HTTP ${res.status}`);
  const text = await res.text();

  let date = '';
  let header: string[] | null = null;
  const genes: Record<string, [string | null, string | null]> = {};

  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith('#')) {
      // 例: "#25 Nov,2026"
      const m = /^#(\d{1,2}) (\w{3}),\s*(\d{4})$/.exec(line.trim());
      if (m && MONTHS[m[2]]) date = `${m[3]}-${MONTHS[m[2]]}-${m[1].padStart(2, '0')}`;
      if (line.startsWith('#Gene Symbol')) header = line.slice(1).split('\t');
      continue;
    }
    if (!header) throw new Error('ヘッダ行（#Gene Symbol ...）が見つかりません');
    const cols = line.split('\t');
    const at = (name: string) => cols[header!.indexOf(name)];
    const symbol = at('Gene Symbol')?.trim();
    if (!symbol) continue;
    genes[symbol] = [score(at('Haploinsufficiency Score')), score(at('Triplosensitivity Score'))];
  }

  const count = Object.keys(genes).length;
  if (count < 1000) throw new Error(`遺伝子が ${count} 件しかありません。形式が変わった可能性があります`);
  if (!date) throw new Error('ファイルの日付を読み取れませんでした');

  writeFileSync(OUT, JSON.stringify({ source: SOURCE, date, genes }) + '\n');
  console.log(`${OUT}: ${count} 遺伝子（${date} 時点）`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

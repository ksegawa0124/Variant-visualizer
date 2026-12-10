/**
 * 解析ロジックのセルフテスト。
 * 実際の NCBI RefSeq レコード (BRCA1 / NM_007294.4) を取得し、既知のバリアントで結果を検証する。
 *
 *   npm run selftest
 */
import {
  allGenesToTsv,
  classifyGene,
  cnvWindow,
  parseBulkCnvs,
  parseCnvPosition,
} from '../src/lib/cnv';
import { parseGenBank } from '../src/lib/genbank';
import { diseaseUrl, formatMb, matchRegion, matchRegions, percent, regionsToTsv } from '../src/lib/regions';
import { parseHgvsC } from '../src/lib/hgvs';
import { parseBulkVariants } from '../src/lib/bulkinput';
import { analyzeVariant } from '../src/lib/variant';

const ACCESSION = 'NM_007294.4';

let pass = 0;
let fail = 0;

function check(name: string, actual: unknown, expected: unknown): void {
  if (actual === expected) {
    pass += 1;
    console.log(`  ok    ${name}: ${String(actual)}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${name}: got ${String(actual)} / want ${String(expected)}`);
  }
}

async function main(): Promise<void> {
  const url =
    'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi' +
    `?db=nuccore&rettype=gb&retmode=text&id=${ACCESSION}`;
  const res = await fetch(url);
  const tx = parseGenBank(await res.text());

  console.log(
    `record ${tx.accession} gene=${tx.gene} MANE=${tx.isMane} length=${tx.sequence.length} ` +
      `CDS=${tx.cdsStart}..${tx.cdsEnd} exons=${tx.exons.length} protein=${tx.proteinId}`,
  );

  const baseline = analyzeVariant(tx, parseHgvsC('c.1='));
  check('GenBank の翻訳と一致', baseline.refProtein.replace(/\*$/, ''), tx.proteinSequence);
  check('BRCA1 タンパク質長 = 1863 aa', baseline.refProtein.replace(/\*$/, '').length, 1863);

  // [HGVS.c, 期待する consequence, 期待する HGVS.p（空文字なら表示のみ）]
  const cases: Array<[string, string, string]> = [
    ['c.68_69del', 'frameshift', 'p.(Glu23ValfsTer17)'], // 185delAG
    ['c.5266dup', 'frameshift', 'p.(Gln1756ProfsTer74)'], // 5382insC
    ['c.181T>G', 'missense', 'p.(Cys61Gly)'], // C61G
    ['c.5503C>T', 'nonsense', 'p.(Arg1835Ter)'],
    ['c.3G>A', 'start_loss', 'p.(Met1?)'],
    ['c.5586_5588del', 'inframe_deletion', ''],
    ['c.66_68dup', 'inframe_duplication', ''],
    ['c.-14T>C', 'utr5', 'p.(=)'],
    ['c.*20C>G', 'utr3', 'p.(=)'],
    ['c.81-2A>G', 'splice_site', 'p.(?)'],
    ['c.5589_5591delinsTT', 'frameshift', ''],
    ['c.68_70inv', '', ''],
    ['c.72_73insA', 'frameshift', ''],
    ['NM_007294.4(BRCA1):c.181T>G', 'missense', 'p.(Cys61Gly)'],
  ];

  for (const [hgvs, wantConsequence, wantP] of cases) {
    console.log(`\n${hgvs}`);
    try {
      const a = analyzeVariant(tx, parseHgvsC(hgvs));
      if (wantConsequence) check('consequence', a.consequence, wantConsequence);
      else console.log(`  info  consequence = ${a.consequence}`);
      if (wantP) check('HGVS.p', a.hgvsP, wantP);
      else console.log(`  info  HGVS.p = ${a.hgvsP}`);
      check(
        'バリアント配列長',
        a.altSequence.length,
        tx.sequence.length - a.refBases.length + a.altBases.length,
      );
      console.log(`  info  ${a.description}`);
      for (const n of a.notes) console.log(`  note  ${n}`);
    } catch (e) {
      console.log(`  FAIL  例外: ${(e as Error).message}`);
      fail += 1;
    }
  }

  // 不正な入力は明示的なエラーになること
  const errorCases = [
    'c.68C>T', // 参照塩基の不一致
    'c.99999A>T', // 範囲外
    'c.68', // バリアント記載なし
    'g.43124096A>T', // 未対応の座標系
    'c.0A>T', // 存在しない位置
    'c.68insA', // 挿入は 2 位置指定が必要
  ];
  for (const hgvs of errorCases) {
    try {
      analyzeVariant(tx, parseHgvsC(hgvs));
      console.log(`\n${hgvs}\n  FAIL  エラーになるべき入力が通過しました`);
      fail += 1;
    } catch (e) {
      console.log(`\n${hgvs}\n  ok    拒否: ${(e as Error).message.slice(0, 80)}…`);
      pass += 1;
    }
  }

  // ---- CNV: 染色体位置の読み取り（1-based・両端を含む）
  console.log('\nCNV の入力解析');
  const pos = (input: string) => {
    const p = parseCnvPosition(input);
    return `${p.chrom}:${p.start}-${p.end}`;
  };
  check('chr17:43,044,295-43,125,364', pos('chr17:43,044,295-43,125,364'), 'chr17:43044295-43125364');
  check('染色体名の chr 省略・.. 区切り', pos('17:100..200'), 'chr17:100-200');
  check('空白区切り・小文字の x', pos('chrx 1000 2000'), 'chrX:1000-2000');
  check('全角数字', pos('chr1：１００－２００'), 'chr1:100-200');
  for (const bad of ['', 'foo', 'chr23:1-2', 'chrM:1-2', 'chr1:0-10', 'chr1:200-100']) {
    try {
      parseCnvPosition(bad);
      console.log(`  FAIL  拒否されるべき入力: "${bad}"`);
      fail += 1;
    } catch {
      console.log(`  ok    拒否: "${bad}"`);
      pass += 1;
    }
  }

  // ---- CNV: 表示範囲は前後 5%、染色体の端を超えない
  const win = cnvWindow({ start: 1000, end: 11000 }, 1_000_000);
  check('前後 5% の余白（下端）', win.lo, 500);
  check('前後 5% の余白（上端）', win.hi, 11500);
  check('染色体の先頭で切る', cnvWindow({ start: 100, end: 10100 }, 1_000_000).lo, 0);
  check('染色体の末尾で切る', cnvWindow({ start: 990_000, end: 999_900 }, 1_000_000).hi, 1_000_000);

  // ---- CNV: 遺伝子との位置関係（範囲 [1000, 2000)）
  const gene = (txStart: number, txEnd: number) => ({
    accession: 'NM_TEST.1',
    gene: 'TEST',
    chrom: 'chr1',
    strand: '+' as const,
    txStart,
    txEnd,
    cdsStart: txStart,
    cdsEnd: txEnd,
    exons: [{ start: txStart, end: txEnd }],
  });
  const region = { start: 1000, end: 2000 };
  for (const [name, g, want] of [
    ['範囲内に収まる', gene(1200, 1800), 'contained'],
    ['境界に一致', gene(1000, 2000), 'contained'],
    ['開始側で切断', gene(500, 1500), 'left'],
    ['終了側で切断', gene(1500, 2500), 'right'],
    ['CNV が遺伝子内', gene(500, 2500), 'spans'],
    ['左に隣接', gene(500, 1000), 'outside'],
    ['右に隣接', gene(2000, 2500), 'outside'],
  ] as const) {
    check(name, classifyGene(g, region).relation, want);
  }

  // ---- CNV: まとめて入力（1 行 1 CNV、種類は行内の語から判定）
  console.log('\nCNV のまとめて入力');
  const bulk = parseBulkCnvs(
    [
      'chr22:18,924,000-21,465,000 Loss',
      '16:29600000-30200000, gain',
      '# コメント',
      '',
      'chr17:43044295-43125364（欠失）',
      'chrX 1000 2000 dup',
      'chr1:100-200',
    ].join('\n'),
  );
  check('種類つきの行だけ読み取る', bulk.entries.length, 4);
  check(
    'Loss の判定と位置の切り出し',
    JSON.stringify(bulk.entries[0]),
    '{"position":"chr22:18,924,000-21,465,000","type":"loss"}',
  );
  check(
    'gain（小文字・カンマ区切り）',
    JSON.stringify(bulk.entries[1]),
    '{"position":"16:29600000-30200000","type":"gain"}',
  );
  check(
    '日本語の「欠失」',
    JSON.stringify(bulk.entries[2]),
    '{"position":"chr17:43044295-43125364","type":"loss"}',
  );
  check('dup は Gain', bulk.entries[3].type, 'gain');
  check('種類のない行は読み飛ばす', bulk.skipped.join('|'), 'chr1:100-200');
  check(
    '読み取った位置がそのまま解析できる',
    bulk.entries.map((e) => pos(e.position)).join(' '),
    'chr22:18924000-21465000 chr16:29600000-30200000 chr17:43044295-43125364 chrX:1000-2000',
  );

  // ---- CNV: 複数 CNV の遺伝子 TSV（CNV を示す列が付く）
  const tsv = allGenesToTsv([
    {
      no: 1,
      region: { chrom: 'chr1', start: 999, end: 2000, type: 'loss' },
      hits: [classifyGene(gene(1200, 1800), region)],
    },
    {
      no: 2,
      region: { chrom: 'chr1', start: 999, end: 2000, type: 'gain' },
      hits: [classifyGene(gene(5000, 6000), region)],
    },
  ]);
  const tsvLines = tsv.trimEnd().split('\n');
  check('TSV: ヘッダ + 範囲内の遺伝子だけ', tsvLines.length, 2);
  check('TSV: CNV 列', tsvLines[1].split('\t').slice(0, 3).join(','), '1,Loss,chr1:1000-2000');

  testExonLevel(tx);
  testRegions();

  console.log(`\n==== pass=${pass} fail=${fail} ====`);
  if (fail > 0) process.exit(1);
}

/** エクソン単位の欠失・重複（BRCA1 NM_007294.4: CDS は c.1 = 転写産物の 114 番目、エクソンは 23 個） */
function testExonLevel(tx: ReturnType<typeof parseGenBank>): void {
  console.log('\nエクソン単位の欠失・重複');
  const run = (v: string) => analyzeVariant(tx, parseHgvsC(v));

  // [入力, 読み枠, consequence, HGVS.p（空なら確認しない）, 正規化した HGVS.c（空なら確認しない）]
  const cases: Array<[string, string, string, string, string]> = [
    // エクソン 3（c.81_134, 54 bp）は in-frame だが、つなぎ目に終止コドンが生じる
    ['exon3del', 'in_frame', 'nonsense', 'p.(Cys27Ter)', 'c.(80+1_81-1)_(134+1_135-1)del'],
    ['c.135-?_212+?del', 'in_frame', 'inframe_deletion', 'p.(Phe46_Arg71del)', 'c.(134+1_135-1)_(212+1_213-1)del'],
    ['c.(134+1_135-1)_(212+1_213-1)del', 'in_frame', 'inframe_deletion', 'p.(Phe46_Arg71del)', ''],
    ['c.81-1500_134+2000del', 'in_frame', 'nonsense', '', 'c.81-1500_134+2000del'],
    ['c.80+500_135-300del', 'in_frame', 'nonsense', '', ''], // 前後のイントロンからエクソン 3 を含む
    ['エクソン3-5欠失', 'out_of_frame', 'nonsense', '', ''],
    ['exon22dup', 'out_of_frame', 'frameshift', '', ''],
    // 開始コドンのあるエクソン 2 の重複: 元の開始コドンは残り、99 bp が in-frame で挿入される
    ['exon2dup', 'in_frame', 'inframe_insertion', '', ''],
    ['exon1del', 'utr', 'utr5', 'p.(=)', 'c.(?_-113)_(-20+1_-19-1)del'],
    ['exon2del', 'start_codon', 'start_loss', 'p.(Met1?)', ''],
    ['exon23del', 'stop_codon', 'stop_loss', 'p.?', ''],
    ['exon23dup', 'undetermined', 'utr3', 'p.(=)', ''],
  ];
  for (const [v, frame, consequence, hgvsP, normalized] of cases) {
    const a = run(v);
    check(`${v}: 読み枠`, a.exonLevel?.frame, frame);
    check(`${v}: consequence`, a.consequence, consequence);
    if (hgvsP) check(`${v}: HGVS.p`, a.hgvsP, hgvsP);
    if (normalized) check(`${v}: HGVS.c`, a.parsed.normalized, normalized);
  }
  check('exon2dup: タンパク質長 1863 → 1896', run('exon2dup').altProtein.replace(/\*$/, '').length, 1896);
  check('exon3-5del: 合計 221 bp', run('exon3-5del').exonLevel?.length, 221);
  check('不確定な側のゲノム座標用アンカー', run('exon3del').exonLevel?.breakpoints.map((b) => `${b.c}${b.unknown ? '?' : ''}`).join(','), '81?,134?');
  check('既知のブレークポイントはオフセットを保つ', run('c.81-1500_134+2000del').exonLevel?.breakpoints.map((b) => `${b.c}${b.offset}`).join(','), '81-1500,1342000');

  // エクソンを丸ごと含まない範囲は、これまでどおりイントロンのバリアントとして扱う
  check('エクソン内にブレークポイント → 従来の解析', run('c.80_100+5del').exonLevel, undefined);
  let error = '';
  try {
    run('exon24del');
  } catch (e) {
    error = (e as Error).message;
  }
  check('存在しないエクソン番号はエラー', error.includes('1〜23'), true);
  error = '';
  try {
    run('c.(?_80)_100del');
  } catch (e) {
    error = (e as Error).message;
  }
  check('エクソン全体を含まない不確定な記載はエラー', error.includes('不確定な位置'), true);

  const bulk = parseBulkVariants('DMD exon 45 - 47 del\nBRCA1 エクソン 3 欠失');
  check('まとめて入力: 空白を含むエクソンの記載', bulk.map((b) => `${b.gene} ${b.variant}`).join(' / '), 'DMD exon45-47del / BRCA1 エクソン3欠失');
}

/** ClinGen の領域との照合（座標は 0-based・半開区間。データは架空の領域） */
function testRegions(): void {
  console.log('\nCNV と ClinGen の領域の照合');
  const r = (id: string, start: number, end: number, hi: string | null, ts: string | null, chrom = 'chr1') => ({
    id, name: id, cytoband: '', chrom, start, end, hi, ts,
    hiDisease: '', tsDisease: '', evaluated: '',
  });
  const regions = [
    r('A', 1000, 2000, '3', '1'), // CNV が全体を含む
    r('B', 500, 5000, '40', '3'), // CNV を内側に含む
    r('C', 2500, 4000, '2', '0'), // 一部だけ重なる
    r('D', 4000, 6000, '3', '3'), // 隣接（重ならない）
    r('E', 1000, 2000, '3', '3', 'chr2'), // 別の染色体
  ];
  const loss = { chrom: 'chr1', start: 900, end: 3000, type: 'loss' as const };
  const hits = matchRegions(loss, regions);
  check('重なる領域だけを返す', hits.map((h) => h.region.id).join(','), 'A,C,B');
  check('Loss は HI を該当スコアにする', hits[0].score, '3');
  check('全体を含む', hits[0].relation, 'covers');
  check('一部が重なる', hits[1].relation, 'partial');
  check('CNV が領域内に収まる', hits[2].relation, 'within');
  check('領域の被覆率（C: 500/1500）', hits[1].regionFraction.toFixed(4), (500 / 1500).toFixed(4));
  check('CNV 側の割合（C: 500/2100）', hits[1].cnvFraction.toFixed(4), (500 / 2100).toFixed(4));
  check('相互の重なり = 小さいほう', hits[1].reciprocal, hits[1].cnvFraction);
  check('半開区間の隣接は重ならない', matchRegion({ ...loss, end: 4000 }, regions[3]), null);

  const gain = { ...loss, type: 'gain' as const };
  check('Gain は TS の高い順', matchRegions(gain, regions).map((h) => `${h.region.id}${h.score}`).join(','), 'B3,A1,C0');
  check('境界ちょうどでも全体を含む', matchRegion({ ...loss, start: 1000, end: 2000 }, regions[0])?.relation, 'covers');
  check('割合の表示は切り上げ', percent(0.00001), '0.1%');
  check('100% 表示', percent(1), '100%');
  check('Mb 表示（1 Mb 以上）', formatMb(2_186_666), '2.19');
  check('Mb 表示（1 Mb 未満）', formatMb(7_201), '0.007');
  check('Mb 表示（ごく短い）', formatMb(500), '<0.001');
  check('疾患 ID のリンク（OMIM）', diseaseUrl('OMIM:188400'), 'https://omim.org/entry/188400');
  check('疾患 ID のリンク（数字のみは OMIM）', diseaseUrl('188400'), 'https://omim.org/entry/188400');

  const tsv = regionsToTsv(hits, 'loss').trimEnd().split('\n');
  check('領域 TSV: ヘッダ + 3 行', tsv.length, 4);
  check('領域 TSV: 1-based の開始位置', tsv[1].split('\t')[4], '1001');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

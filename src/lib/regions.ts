/**
 * CNV と ClinGen の領域（反復性 CNV・微細欠失/重複症候群の領域など）の照合。
 *
 * 領域の座標は scripts/update-clingen.ts が ClinGen の region curation list から作る
 * src/data/clingen-regions.json を使う。座標はアプリ内部と同じ 0-based・半開区間 [start, end)。
 *
 * 照合は位置の重なりを示すだけで、病原性の判定はしない。
 * Loss は Haploinsufficiency（HI）、Gain は Triplosensitivity（TS）のスコアを「該当するスコア」として扱う。
 */

import data from '../data/clingen-regions.json';
import type { Assembly } from './ncbi';
import type { CnvRegion, CnvType } from './cnv';

export interface DosageRegion {
  /** 例: "ISCA-37446" */
  id: string;
  /** 例: "22q11.2 recurrent (DGS/VCFS) region (proximal, A-D) (includes TBX1)" */
  name: string;
  cytoband: string;
  chrom: string;
  /** 0-based・半開区間 */
  start: number;
  end: number;
  hi: string | null;
  ts: string | null;
  /** 例: "MONDO:0008564"（空文字のこともある） */
  hiDisease: string;
  tsDisease: string;
  /** ClinGen の最終評価日（ファイルの値そのまま） */
  evaluated: string;
}

type RegionFile = Record<Assembly, { source: string; date: string; regions: DosageRegion[] }>;
const FILE = data as unknown as RegionFile;

/** リファレンスゲノムに対応する領域の一覧（取り込み前は空） */
export function dosageRegions(assembly: Assembly): DosageRegion[] {
  return FILE[assembly]?.regions ?? [];
}

/** 同梱している領域一覧の日付（YYYY-MM-DD）。未取り込みなら空文字 */
export function regionDataDate(assembly: Assembly): string {
  return FILE[assembly]?.date ?? '';
}

/** ClinGen の領域のページ（dbVar 上の ClinGen 領域ページ） */
export function regionUrl(id: string): string {
  return `https://www.ncbi.nlm.nih.gov/projects/dbvar/clingen/clingen_region.cgi?id=${encodeURIComponent(id)}`;
}

/** MONDO / OMIM の ID をページへの URL にする。分からない形式なら null */
export function diseaseUrl(id: string): string | null {
  const s = id.trim();
  let m = /^MONDO:(\d+)$/i.exec(s);
  if (m) return `https://monarchinitiative.org/MONDO:${m[1]}`;
  m = /^(?:OMIM:)?(\d{6})$/i.exec(s);
  if (m) return `https://omim.org/entry/${m[1]}`;
  return null;
}

/**
 * CNV と領域の位置関係
 *   covers  … CNV が領域全体を含む（同じ範囲を含む）
 *   within  … CNV が領域の内側に収まる（領域の一部だけが変化している）
 *   partial … 一部だけ重なる（ブレークポイントが領域内にある）
 */
export type RegionRelation = 'covers' | 'within' | 'partial';

export const REGION_RELATION_LABEL: Record<RegionRelation, string> = {
  covers: '領域全体を含む',
  within: 'CNV が領域内に収まる',
  partial: '一部が重なる',
};

export interface RegionHit {
  region: DosageRegion;
  relation: RegionRelation;
  /** 重なる長さ（bp） */
  overlap: number;
  /** 領域のうち CNV が覆う割合（0〜1） */
  regionFraction: number;
  /** CNV のうち領域と重なる割合（0〜1） */
  cnvFraction: number;
  /** 相互の重なり（reciprocal overlap）= 両割合の小さいほう */
  reciprocal: number;
  /** CNV の種類に該当するスコア（Loss → HI、Gain → TS） */
  score: string | null;
}

/** CNV の種類に該当するスコアの名前 */
export function relevantScoreName(type: CnvType): 'HI' | 'TS' {
  return type === 'loss' ? 'HI' : 'TS';
}

/** 並べ替えの優先度（小さいほど先）: 3 → 2 → 1 → 0 → 30 → 40 → 未評価 */
const SCORE_RANK: Record<string, number> = { '3': 0, '2': 1, '1': 2, '0': 3, '30': 4, '40': 5 };
function scoreRank(score: string | null): number {
  return score === null ? 6 : (SCORE_RANK[score] ?? 6);
}
const RELATION_RANK: Record<RegionRelation, number> = { covers: 0, within: 1, partial: 2 };

export function matchRegion(cnv: CnvRegion, region: DosageRegion): RegionHit | null {
  if (cnv.chrom !== region.chrom) return null;
  const overlap = Math.min(cnv.end, region.end) - Math.max(cnv.start, region.start);
  if (overlap <= 0) return null;

  const relation: RegionRelation =
    cnv.start <= region.start && region.end <= cnv.end
      ? 'covers'
      : region.start <= cnv.start && cnv.end <= region.end
        ? 'within'
        : 'partial';
  const regionFraction = overlap / (region.end - region.start);
  const cnvFraction = overlap / (cnv.end - cnv.start);
  return {
    region,
    relation,
    overlap,
    regionFraction,
    cnvFraction,
    reciprocal: Math.min(regionFraction, cnvFraction),
    score: cnv.type === 'loss' ? region.hi : region.ts,
  };
}

/**
 * CNV に重なる領域を、該当するスコアの高い順 → 位置関係（全体を含む → 収まる → 一部）
 * → 領域の被覆率の高い順に並べて返す。
 */
export function matchRegions(cnv: CnvRegion, regions: DosageRegion[]): RegionHit[] {
  const hits: RegionHit[] = [];
  for (const r of regions) {
    const h = matchRegion(cnv, r);
    if (h) hits.push(h);
  }
  return hits.sort(
    (a, b) =>
      scoreRank(a.score) - scoreRank(b.score) ||
      RELATION_RANK[a.relation] - RELATION_RANK[b.relation] ||
      b.regionFraction - a.regionFraction ||
      a.region.start - b.region.start,
  );
}

/** 割合を「87.5%」の形にする（0.1% 未満の重なりも 0% と表示しないよう切り上げる） */
export function percent(f: number): string {
  if (f >= 1) return '100%';
  const v = Math.ceil(f * 1000) / 10;
  return `${v.toFixed(1)}%`;
}

/**
 * 長さを Mb 単位の数値にする（単位は付けない）。
 * 1 Mb 以上は小数 2 桁、それ未満は小数 3 桁。0.001 Mb 未満は "<0.001"。
 */
export function formatMb(bp: number): string {
  const mb = bp / 1e6;
  if (mb >= 1) return mb.toFixed(2);
  if (mb < 0.001) return '<0.001';
  return mb.toFixed(3);
}

/** 照合結果の要点（一覧表・概要に出す 1 行の説明） */
export function hitNote(h: RegionHit, type: CnvType): string {
  const name = relevantScoreName(type);
  switch (h.score) {
    case '3':
    case '2':
    case '1':
      return h.relation === 'covers'
        ? `${name} score ${h.score} の領域全体を含みます`
        : `${name} score ${h.score} の領域と一部が重なります（領域の ${percent(h.regionFraction)}）`;
    case '40':
      return `${name} について量感受性の可能性は低いと評価された領域です`;
    case '30':
      return `${name} score 30（常染色体潜性の表現型に関連）の領域です`;
    case '0':
      return `${name} について根拠がない（score 0）領域です`;
    default:
      return `${name} は未評価の領域です`;
  }
}

const TSV_HEADER = [
  'ClinGen ID',
  '領域名',
  'バンド',
  '染色体',
  '開始(1-based)',
  '終了',
  'HI score',
  'TS score',
  '該当するスコア',
  'CNV との関係',
  'Overlapしている長さ(bp)',
  'Overlapしている割合',
  'CNV のうち重なる割合',
  '相互の重なり',
  'HI 疾患 ID',
  'TS 疾患 ID',
  '最終評価日',
];

function regionRows(hits: RegionHit[], type: CnvType): Array<Array<string | number>> {
  return hits.map((h) => [
    h.region.id,
    h.region.name,
    h.region.cytoband,
    h.region.chrom,
    h.region.start + 1,
    h.region.end,
    h.region.hi ?? '未評価',
    h.region.ts ?? '未評価',
    `${relevantScoreName(type)} ${h.score ?? '未評価'}`,
    REGION_RELATION_LABEL[h.relation],
    h.overlap,
    percent(h.regionFraction),
    percent(h.cnvFraction),
    percent(h.reciprocal),
    h.region.hiDisease,
    h.region.tsDisease,
    h.region.evaluated,
  ]);
}

/** 重なる領域の一覧をタブ区切りテキストにする */
export function regionsToTsv(hits: RegionHit[], type: CnvType): string {
  const rows = regionRows(hits, type).map((r) => r.join('\t'));
  return [TSV_HEADER.join('\t'), ...rows].join('\n') + '\n';
}

/** 複数の CNV の領域を、CNV を示す列を先頭に付けて 1 つの表にまとめる */
export function allRegionsToTsv(
  items: Array<{ no: number; region: CnvRegion; hits: RegionHit[] }>,
): string {
  const header = ['CNV', 'CNVの種類', 'CNVの範囲(1-based)', ...TSV_HEADER];
  const rows = items.flatMap(({ no, region, hits }) =>
    regionRows(hits, region.type).map((r) =>
      [
        no,
        region.type === 'loss' ? 'Loss' : 'Gain',
        `${region.chrom}:${region.start + 1}-${region.end}`,
        ...r,
      ].join('\t'),
    ),
  );
  return [header.join('\t'), ...rows].join('\n') + '\n';
}

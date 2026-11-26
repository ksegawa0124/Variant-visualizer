import dosage from '../data/clingen-dosage.json';

/** ClinGen の Dosage Sensitivity（遺伝子量感受性）で、その遺伝子のページを開く URL */
export function clingenDosageUrl(gene: string): string {
  return `https://search.clinicalgenome.org/kb/gene-dosage/${encodeURIComponent(gene)}`;
}

/** 同梱している ClinGen の一覧の日付（YYYY-MM-DD） */
export const CLINGEN_DATE: string = dosage.date;

const GENES = dosage.genes as unknown as Record<string, [string | null, string | null]>;

/** ClinGen が各スコアに付けている説明 */
export const DOSAGE_SCORE_TEXT: Record<string, string> = {
  '0': 'No evidence available',
  '1': 'Little evidence for dosage pathogenicity',
  '2': 'Some evidence for dosage pathogenicity',
  '3': 'Sufficient evidence for dosage pathogenicity',
  '30': 'Gene associated with autosomal recessive phenotype',
  '40': 'Dosage sensitivity unlikely',
};

/**
 * 遺伝子の HI / TS スコア。
 * - ClinGen の一覧にない遺伝子は undefined
 * - 一覧にあるが「Not yet evaluated」のスコアは null
 */
export function clingenDosage(
  gene: string,
): { hi: string | null; ts: string | null } | undefined {
  const s = GENES[gene];
  return s && { hi: s[0], ts: s[1] };
}

/** ClinGen で HI・TS のどちらかのスコアが付いている（キュレーション済みの）遺伝子か */
export function isDosageCurated(gene: string): boolean {
  const d = gene ? clingenDosage(gene) : undefined;
  return !!d && (d.hi !== null || d.ts !== null);
}

/** 表・TSV に出すスコアの文字列 */
export function scoreLabel(score: string | null | undefined): string {
  if (score === undefined) return '—';
  if (score === null) return '未評価';
  return score;
}

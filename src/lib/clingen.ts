/** ClinGen の Dosage Sensitivity（遺伝子量感受性）で、その遺伝子のページを開く URL */
export function clingenDosageUrl(gene: string): string {
  return `https://search.clinicalgenome.org/kb/gene-dosage/${encodeURIComponent(gene)}`;
}

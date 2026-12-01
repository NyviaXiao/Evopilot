import { existsSync } from 'node:fs';

export function datasetCompanionPaths(inputPath: string) {
 const plink1=inputPath.replace(/\.(bed|bim|fam)$/i,'');
 if(/\.(bed|bim|fam)$/i.test(inputPath)) return [`${plink1}.bed`,`${plink1}.bim`,`${plink1}.fam`];

 const plink2=inputPath.replace(/\.(pgen|pvar(?:\.zst)?|psam)$/i,'');
 if(/\.(pgen|pvar(?:\.zst)?|psam)$/i.test(inputPath)) {
  const pvar=existsSync(`${plink2}.pvar`)?`${plink2}.pvar`:`${plink2}.pvar.zst`;
  return [`${plink2}.pgen`,pvar,`${plink2}.psam`,...(existsSync(`${plink2}.pgen.pgi`)?[`${plink2}.pgen.pgi`]:[])];
 }

 if(/\.bcf$/i.test(inputPath)) return [inputPath,...(existsSync(`${inputPath}.csi`)?[`${inputPath}.csi`]:[])];
 if(/\.vcf(?:\.gz)?$/i.test(inputPath)) return [inputPath,...(existsSync(`${inputPath}.tbi`)?[`${inputPath}.tbi`]:[]),...(existsSync(`${inputPath}.csi`)?[`${inputPath}.csi`]:[])];
 return [inputPath];
}

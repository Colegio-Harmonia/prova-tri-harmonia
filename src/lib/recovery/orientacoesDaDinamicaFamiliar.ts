const apoios: Array<[RegExp, string]> = [
  [/\b(?:instrucoes|comandos|orientacoes) (?:curt[ao]s|breves|simples)\b/, 'Use instruções curtas e diretas.'],
  [/\b(?:uma instrucao (?:por vez|de cada vez)|(?:instrucoes|comandos|tarefas) em etapas|passo a passo)\b/, 'Apresente as instruções em etapas curtas.'],
  [/\b(?:textos|paragrafos|frases|enunciados) curt[ao]s\b/, 'Divida o texto em trechos curtos.'],
  [/\b(?:linguagem literal|linguagem concreta|linguagem simples)\b/, 'Use linguagem concreta e explícita.'],
  [/\b(?:palavras[- ]chave em negrito|destaque (?:de|das|dos) (?:palavras[- ]chave|comandos|verbos))\b/, 'Destaque os comandos e as palavras-chave.'],
]

/** Transmite ao modelo apenas instruções pedagógicas padronizadas. */
export function orientacoesDaDinamicaFamiliar(dinamica?: string | null): string[] {
  const trechos = (dinamica ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[.!?;\n]+/)
    .filter(trecho => /\b(?:se beneficia|beneficia-se|ajuda|ajudam|funciona melhor|responde melhor|compreende melhor|entende melhor|precisa de|prefere|recomenda-se|recomendado|recomendada|sugere-se|usar|use)\b/.test(trecho)
      && !/\b(?:nao|nunca|sem|evitar|evite|rejeita|recusa|dispensa)\b/.test(trecho))
  return apoios.filter(([padrao]) => trechos.some(trecho => padrao.test(trecho))).map(([, instrucao]) => instrucao)
}

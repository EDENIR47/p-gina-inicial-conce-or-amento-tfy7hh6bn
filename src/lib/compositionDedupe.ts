/**
 * CONCE — Deduplicação da Biblioteca de Composições
 *
 * Regra estabelecida pelo usuário (v0.0.189): composições com a MESMA
 * descrição (normalizada: trim, espaços colapsados, sem acentos, caixa alta)
 * + unidade + especialidade são a MESMA CPU — apenas 1 cópia deve existir.
 *
 * Motivação: composições criadas pela UI com código genérico ("CONCE-CPU-",
 * sufixo vazio) acumulavam cópias no localStorage — cada gravação gerava um
 * local_id novo (comp-<timestamp>) e o dedupe por código não funcionava.
 */

/** Normaliza texto para comparação: trim, espaços colapsados, sem acentos, caixa alta. */
export function normalizeCompositionText(value?: string | null): string {
  if (!value) return ''
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
}

/** Chave de dedupe: descrição normalizada + unidade + especialidade. */
export function getCompositionDedupeKey(comp: any): string {
  if (!comp) return ''
  return [
    normalizeCompositionText(comp.description),
    normalizeCompositionText(comp.unit),
    normalizeCompositionText(comp.specialty),
  ].join('|')
}

/** Timestamp de recência de uma composição (updatedAt, ou 1ª entrada do histórico). */
function getCompositionRecency(comp: any): number {
  const iso = (comp as any)?.updatedAt || (comp as any)?.updated
  let ts = Date.parse(iso || '') || 0
  if (!ts && Array.isArray(comp?.versionsHistory) && comp.versionsHistory.length > 0) {
    ts = Date.parse(comp.versionsHistory[0]?.date || '') || 0
  }
  return ts
}

/**
 * Remove cópias repetidas da lista: agrupa por descrição normalizada + unidade +
 * especialidade e mantém apenas 1 de cada grupo — a de `updated` mais recente.
 * Em empate de recência, vence a que aparece PRIMEIRO na lista (nas listas
 * mescladas, as composições do cloud vêm antes — cloud vence no empate).
 * Estável: a ordem relativa dos vencedores é preservada.
 */
export function dedupeCompositions<T = any>(list: T[]): T[] {
  if (!Array.isArray(list)) return []
  const keyToIndex = new Map<string, number>()
  const result: T[] = []

  for (const comp of list) {
    if (!comp) continue
    const key = getCompositionDedupeKey(comp)
    const existingIdx = keyToIndex.get(key)

    if (existingIdx === undefined) {
      keyToIndex.set(key, result.length)
      result.push(comp)
      continue
    }

    const current = result[existingIdx]
    const incomingTs = getCompositionRecency(comp)
    const currentTs = getCompositionRecency(current)
    // Estritamente mais recente vence; empate mantém o primeiro (cloud).
    if (incomingTs > currentTs) {
      result[existingIdx] = comp
    }
  }

  return result
}

/**
 * Gera o próximo código sequencial de composição própria CONCE:
 * "CONCE-CPU-001", "CONCE-CPU-002", ... baseado no maior sufixo numérico já
 * existente na lista (correção do bug do sufixo vazio em "CONCE-CPU-").
 */
export function generateNextConceCpuCode(existing: any[]): string {
  let max = 0
  for (const c of existing || []) {
    const code = String(c?.code || '')
      .trim()
      .toUpperCase()
    const m = /^CONCE-CPU-(\d+)$/.exec(code)
    if (m) {
      const n = parseInt(m[1], 10)
      if (Number.isFinite(n) && n > max) max = n
    }
  }
  return `CONCE-CPU-${String(max + 1).padStart(3, '0')}`
}

/**
 * Código digitado/pendente precisa de geração automática?
 * Coberta: vazio, "CONCE-CPU-" / "CONCE-CPU" (sufixo vazio — o bug) e o
 * fallback antigo "CONCE-001".
 */
export function needsGeneratedConceCpuCode(code?: string | null): boolean {
  const trimmed = String(code || '')
    .trim()
    .toUpperCase()
  return !trimmed || trimmed === 'CONCE-CPU-' || trimmed === 'CONCE-CPU' || trimmed === 'CONCE-001'
}

/**
 * Resolve o código final de uma composição nova: se o código digitado/pendente
 * for genérico ou vazio (bug do sufixo vazio em "CONCE-CPU-"), gera o próximo
 * código sequencial CONCE-CPU-NNN único na lista. Caso o código informado já
 * exista na lista, gera um sufixo sequencial garantido.
 */
export function generateCompositionCode(
  pendingCode: string | null | undefined,
  existing: any[],
): string {
  const trimmed = String(pendingCode || '')
    .trim()
    .toUpperCase()
  const taken = new Set(
    (existing || [])
      .map((c) =>
        String(c?.code || '')
          .trim()
          .toUpperCase(),
      )
      .filter(Boolean),
  )

  if (needsGeneratedConceCpuCode(trimmed)) {
    return generateNextConceCpuCode(existing)
  }

  if (!taken.has(trimmed)) return trimmed

  // Código informado já existe: gera sequencial único a partir do maior CONCE-CPU-NNN
  let candidate = generateNextConceCpuCode(existing)
  while (taken.has(candidate)) {
    const m = /^CONCE-CPU-(\d+)$/.exec(candidate)
    const n = m ? parseInt(m[1], 10) : 0
    candidate = `CONCE-CPU-${String(n + 1).padStart(3, '0')}`
  }
  return candidate
}

/**
 * Testes da deduplicação da Biblioteca de Composições (regra v0.0.189).
 * Executados via runAbcTests-style: função exportada rodada em dev/QA.
 */
import {
  normalizeCompositionText,
  getCompositionDedupeKey,
  dedupeCompositions,
  generateNextConceCpuCode,
  needsGeneratedConceCpuCode,
  generateCompositionCode,
} from './compositionDedupe'

let failures = 0
function check(name: string, cond: boolean) {
  if (!cond) {
    failures++
    console.error(`[compositionDedupe.test] FALHOU: ${name}`)
  }
}

export function runCompositionDedupeTests(): number {
  failures = 0

  // normalizeCompositionText
  check(
    'normaliza acentos/caixa/espaços',
    normalizeCompositionText('  Pintura   de Teto  ') === 'PINTURA DE TETO',
  )
  check(
    'normaliza acentos',
    normalizeCompositionText('Rejuntamento cerâmico') === 'REJUNTAMENTO CERAMICO',
  )

  // getCompositionDedupeKey
  const k1 = getCompositionDedupeKey({
    description: 'Pintura de teto',
    unit: 'm²',
    specialty: 'Pinturas',
  })
  const k2 = getCompositionDedupeKey({
    description: 'PINTURA DE TETO',
    unit: 'M2',
    specialty: 'PINTURAS',
  })
  check('chave de dedupe igual para textos equivalentes', k1 === k2)
  check(
    'chave de dedupe difere para unidade diferente',
    k1 !==
      getCompositionDedupeKey({ description: 'Pintura de teto', unit: 'm', specialty: 'Pinturas' }),
  )

  // dedupeCompositions — caso real do usuário: PINTURA DE TETO repetida
  const base = { unit: 'm²', specialty: 'Pinturas' }
  const copies = [
    {
      id: 'cloud-1',
      code: 'CONCE-CPU-',
      description: 'PINTURA DE TETO EM LOCAL COM PINTURA EXISTENTE',
      ...base,
      updatedAt: '2026-11-01T10:00:00Z',
    },
    {
      id: 'comp-1000',
      code: 'CONCE-CPU-',
      description: 'Pintura de Teto em Local com Pintura Existente',
      ...base,
      updatedAt: '2026-11-05T10:00:00Z',
    },
    {
      id: 'comp-2000',
      code: 'CONCE-CPU-',
      description: 'PINTURA DE TETO EM LOCAL COM PINTURA EXISTENTE',
      ...base,
      updatedAt: '2026-11-03T10:00:00Z',
    },
  ]
  const deduped = dedupeCompositions(copies as any[])
  check('PINTURA DE TETO colapsa para 1 item', deduped.length === 1)
  check('mantém a cópia mais recente (comp-1000)', (deduped[0] as any).id === 'comp-1000')

  // Empate de recência: prefere o primeiro da lista (cloud)
  const tied = dedupeCompositions([
    { id: 'cloud', description: 'X', ...base, updatedAt: '2026-11-01T10:00:00Z' },
    { id: 'local', description: 'X', ...base, updatedAt: '2026-11-01T10:00:00Z' },
  ] as any[])
  check('empate de recência prefere o cloud (primeiro)', (tied[0] as any).id === 'cloud')

  // Itens diferentes (unidade distinta) NÃO são colapsados
  const distinct = dedupeCompositions([
    { id: 'a', description: 'Pintura', unit: 'm²', specialty: 'Pinturas' },
    { id: 'b', description: 'Pintura', unit: 'm', specialty: 'Pinturas' },
  ] as any[])
  check('unidade diferente: não colapsa', distinct.length === 2)

  // Geração de código
  check(
    'needsGenerated: CONCE-CPU- (sufixo vazio)',
    needsGeneratedConceCpuCode('CONCE-CPU-') === true,
  )
  check('needsGenerated: vazio', needsGeneratedConceCpuCode('') === true)
  check(
    'needsGenerated: CONCE-001 (fallback antigo)',
    needsGeneratedConceCpuCode('CONCE-001') === true,
  )
  check(
    'needsGenerated: código real não regenera',
    needsGeneratedConceCpuCode('CONCE-CPU-007') === false,
  )

  check(
    'próximo código após 002 é 003',
    generateNextConceCpuCode([{ code: 'CONCE-CPU-002' }]) === 'CONCE-CPU-003',
  )
  check('próximo código sem existentes é 001', generateNextConceCpuCode([]) === 'CONCE-CPU-001')
  check(
    'código vazio é gerado',
    generateCompositionCode('CONCE-CPU-', [{ code: 'CONCE-CPU-004' }]) === 'CONCE-CPU-005',
  )
  check(
    'código único digitado é preservado',
    generateCompositionCode('CONCE-PINT-001', []) === 'CONCE-PINT-001',
  )
  check(
    'código duplicado gera sequencial',
    generateCompositionCode('CONCE-CPU-001', [{ code: 'CONCE-CPU-001' }]) === 'CONCE-CPU-002',
  )

  return failures
}
